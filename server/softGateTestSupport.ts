import type { Express } from "express";
import { softMarketingWriteGate, SOFT_MARKETING_WRITES_DISABLED } from "./softMarketingPhase";

/**
 * Test support only; nothing in the app imports this file.
 *
 * With the soft-marketing gate on, every paused route answers 503 before its handler runs, so a test
 * written for that handler's own behaviour (ownership checks, validation, response shape) would only
 * see the 503. Call this after registerRoutes() to take the gate out of the app under test. The paused
 * routes themselves are covered with the gate in place by softMarketingPhase.test.ts, which asserts the
 * 503 for every entry of DISABLED_ROUTES against the real route table.
 *
 * Returns how many gate layers were removed (0 when the flag is off and the gate does nothing, or when
 * it was not installed).
 */
export function openSoftMarketingGateForTests(app: Express): number {
  const stack: Array<{ handle?: unknown }> | undefined = (app as any)._router?.stack;
  if (!stack) return 0;
  let removed = 0;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].handle === softMarketingWriteGate) {
      stack.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

/** True when the gate is switched on in this build (the production setting). */
export const gateIsOn = SOFT_MARKETING_WRITES_DISABLED;
