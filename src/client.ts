// Runs in the browser. Collects a few signals and solves proof-of-work challenges.
// Nothing leaves the page unless you send it: no network calls, no cookies, no fingerprint.

import type { ClientSignals } from "./signals.js";

export type { ClientSignals } from "./signals.js";
export { solveChallenge, encodeSolution, type Challenge, type Solution } from "./pow.js";

interface Env {
  navigator: Partial<Navigator> & { userAgentData?: { brands?: { brand: string }[] } };
  window: { chrome?: unknown; outerWidth?: number; outerHeight?: number };
}

/** Read the signals from a browser environment. Exposed for testing. */
export function readSignals(env: Env, interactions: ClientSignals["interactions"], elapsed: number): ClientSignals {
  const n = env.navigator;
  return {
    v: 1,
    userAgent: n.userAgent ?? "",
    webdriver: typeof n.webdriver === "boolean" ? n.webdriver : null,
    languages: n.languages?.length ?? 0,
    plugins: n.plugins?.length ?? 0,
    chromeObject: env.window.chrome !== undefined,
    headlessBrand: Boolean(n.userAgentData?.brands?.some((b) => /HeadlessChrome/i.test(b.brand))),
    outerWidth: env.window.outerWidth ?? 0,
    outerHeight: env.window.outerHeight ?? 0,
    interactions: { ...interactions },
    elapsed: Math.round(elapsed),
  };
}

export interface Collector {
  /** The signals so far. */
  read(): ClientSignals;
  /** The signals as a compact string, for a hidden form field or an `x-ishuman` header. */
  encode(): string;
  /** Stop listening for input events. */
  stop(): void;
}

/**
 * Start collecting as early as possible (when the page loads), and read the signals when the
 * visitor submits a form or takes an action.
 *
 * ```js
 * import { collect } from "@trustbot/ishuman/client";
 *
 * const signals = collect();
 * form.addEventListener("submit", () => { form.elements.ishuman.value = signals.encode(); });
 * ```
 */
export function collect(): Collector {
  if (typeof window === "undefined" || typeof navigator === "undefined") throw new Error("collect() runs in the browser");
  const start = performance.now();
  const counts = { pointer: 0, key: 0, touch: 0, scroll: 0 };
  // Only events a real device produced: scripts can dispatch events, but not trusted ones.
  const on = (type: string, field: keyof typeof counts) => {
    const handler = (e: Event) => {
      if (e.isTrusted) counts[field]++;
    };
    window.addEventListener(type, handler, { passive: true, capture: true });
    return () => window.removeEventListener(type, handler, { capture: true });
  };
  const offs = [on("pointermove", "pointer"), on("pointerdown", "pointer"), on("keydown", "key"), on("touchstart", "touch"), on("wheel", "scroll"), on("scroll", "scroll")];
  const read = () => readSignals({ navigator, window: window as Env["window"] }, counts, performance.now() - start);
  return {
    read,
    encode: () => btoa(JSON.stringify(read())),
    stop: () => offs.forEach((off) => off()),
  };
}
