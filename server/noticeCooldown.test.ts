import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCooldownMinutes, noticeCooldownMs, claimNotice, releaseNotice, resetNoticeCooldown, noticeCooldownSize,
  DEFAULT_NOTICE_COOLDOWN_MINUTES, MAX_NOTICE_COOLDOWN_MINUTES,
} from "./services/noticeCooldown";

test("cooldown config: default 15 minutes; numbers from 0 to 1440 are used; anything else falls back to the default", () => {
  assert.equal(DEFAULT_NOTICE_COOLDOWN_MINUTES, 15);
  for (const v of [undefined, null, "", "  "]) assert.equal(parseCooldownMinutes(v as any), 15, String(v));
  assert.equal(parseCooldownMinutes("30"), 30);
  assert.equal(parseCooldownMinutes(" 5 "), 5);
  assert.equal(parseCooldownMinutes("0.5"), 0.5);
  assert.equal(parseCooldownMinutes("0"), 0);
  assert.equal(parseCooldownMinutes(String(MAX_NOTICE_COOLDOWN_MINUTES)), MAX_NOTICE_COOLDOWN_MINUTES);
  for (const v of ["abc", "-1", "NaN", "Infinity", "1e9", "1441", "15 minutes"]) assert.equal(parseCooldownMinutes(v), 15, v);
});

test("the window length is read from REVITASCORE_NOTICE_COOLDOWN_MINUTES each time", () => {
  const prev = process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES;
  try {
    delete process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES;
    assert.equal(noticeCooldownMs(), 15 * 60_000);
    process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = "2";
    assert.equal(noticeCooldownMs(), 120_000);
    process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = "oops";
    assert.equal(noticeCooldownMs(), 15 * 60_000);
  } finally {
    if (prev === undefined) delete process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES; else process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = prev;
  }
});

test("one claim per recipient per window; case-insensitive; independent recipients; expires; release gives the claim back", () => {
  const prev = process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES;
  process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = "10";
  try {
    resetNoticeCooldown();
    const t0 = 1_000_000;
    assert.equal(claimNotice("a@example.invalid", t0), true);
    assert.equal(claimNotice("a@example.invalid", t0 + 1), false);
    assert.equal(claimNotice("A@Example.INVALID ", t0 + 599_999), false);
    assert.equal(claimNotice("b@example.invalid", t0 + 5), true, "another recipient is independent");
    assert.equal(claimNotice("a@example.invalid", t0 + 600_000), true, "window over");
    assert.equal(claimNotice("a@example.invalid", t0 + 600_001), false);
    releaseNotice("a@example.invalid");
    assert.equal(claimNotice("a@example.invalid", t0 + 600_002), true, "released after a failed send");
    process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = "0";
    assert.equal(claimNotice("a@example.invalid", t0 + 600_003), true, "0 disables the cooldown");
    assert.equal(claimNotice("a@example.invalid", t0 + 600_004), true);
  } finally {
    resetNoticeCooldown();
    if (prev === undefined) delete process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES; else process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES = prev;
  }
});

test("the in-memory table is bounded", () => {
  resetNoticeCooldown();
  for (let i = 0; i < 5200; i++) claimNotice(`u${i}@example.invalid`, 1000 + i);
  assert.ok(noticeCooldownSize() <= 5000, String(noticeCooldownSize()));
  resetNoticeCooldown();
});
