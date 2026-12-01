import { verify, type Options as TrustbotOptions, type Result as BotResult } from "trustbot";
import { verifySolution, type Solution } from "./pow.js";
import { clientSignals, decodeClient, headerSignals, type ClientSignals, type Reason } from "./signals.js";

export { createChallenge, verifySolution, solveChallenge, encodeSolution, type Challenge, type ChallengeOptions, type Solution, type SolutionCheck } from "./pow.js";
export { automationTool, decodeClient, type ClientSignals, type Reason } from "./signals.js";

declare const __VERSION__: string;
/** Version of this package. */
export const version: string = typeof __VERSION__ === "string" ? __VERSION__ : "0.0.0-dev";

/**
 * - `bot`: proven or self-declared: a known bot (verified or fake), or an automation tool
 * - `likely-bot`: several automation tell-tales
 * - `uncertain`: not enough to say either way, which is normal from headers alone
 * - `likely-human`: looks like a real browser with a person behind it
 *
 * There's no "human" verdict: nothing can prove that.
 */
export type Verdict = "bot" | "likely-bot" | "uncertain" | "likely-human";

export interface Assessment {
  /** 0 to 100: how much this looks like a person using a real browser. */
  score: number;
  verdict: Verdict;
  /** Every signal that counted, with its effect on the score. */
  reasons: Reason[];
  /** trustbot's verdict, when the request names a bot or is signed. */
  bot?: BotResult;
}

export interface Input {
  /** A Fetch Request: its headers and URL are used. */
  request?: Request;
  /** Request headers, when you don't pass `request`. A Headers object or Node/Express `req.headers`. */
  headers?: Headers | Record<string, string | string[] | undefined>;
  /** Full URL, when you don't pass `request`. Used to tell HTTPS from HTTP. */
  url?: string;
  /** The client's IP, from your platform. Needed to check bots that name themselves. */
  ip?: string;
  /** What `@trustbot/ishuman/client` collected: the object, or its `encode()` string. */
  client?: ClientSignals | string | null;
  /** A solved proof-of-work challenge: the object, or its `encodeSolution()` string. */
  pow?: Solution | string | null;
}

export interface Options {
  /** Your secret for proof-of-work challenges. Needed to check `input.pow`. */
  powSecret?: string;
  /** Options for trustbot's bot check, e.g. `{ offline: true }`. */
  trustbot?: TrustbotOptions;
}

function headerGetter(input: Input): (name: string) => string | undefined {
  const h = input.headers ?? input.request?.headers;
  if (!h) return () => undefined;
  if (typeof (h as Headers).get === "function") return (name) => (h as Headers).get(name) ?? undefined;
  const lower = Object.fromEntries(Object.entries(h as Record<string, string | string[] | undefined>).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(", ") : v]));
  return (name) => lower[name.toLowerCase()] ?? undefined;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * How much a request looks like a person using a real browser, with the reasons.
 *
 * ```js
 * import { assess } from "@trustbot/ishuman";
 *
 * const { verdict, score, reasons } = await assess({ request, ip, client: form.get("ishuman") });
 * if (verdict === "bot" || verdict === "likely-bot") return new Response("Please try again", { status: 403 });
 * ```
 */
export async function assess(input: Input, options: Options = {}): Promise<Assessment> {
  const get = headerGetter(input);
  const reasons: Reason[] = [];

  // 1. Bots that name themselves, checked by trustbot: real or fake, they aren't people.
  let bot: BotResult | undefined;
  if (input.ip) {
    const headers = input.headers ?? input.request?.headers;
    bot = await verify({ ip: input.ip, request: input.request, headers: headers as Headers | undefined, url: input.url }, options.trustbot);
    if (bot.verdict === "verified" || bot.verdict === "spoofed" || bot.verdict === "unverifiable") {
      const name = bot.bot?.name ?? "a bot";
      const detail = bot.verdict === "verified" ? `a verified ${name}` : bot.verdict === "spoofed" ? `a fake ${name}: ${bot.reason}` : `says it's ${name}`;
      return { score: 0, verdict: "bot", reasons: [{ signal: `bot-${bot.verdict}`, effect: -100, detail }], bot };
    }
  }

  // 2. Request headers.
  const url = input.url ?? input.request?.url;
  const secure = url ? url.startsWith("https:") : true;
  const fromHeaders = headerSignals(get, secure);
  reasons.push(...fromHeaders.reasons);
  if (fromHeaders.tool) return { score: 0, verdict: "bot", reasons, bot };

  // 3. What the browser reported, if anything.
  if (input.client != null) {
    const c = decodeClient(input.client);
    if (c) reasons.push(...clientSignals(c, get("user-agent")));
    else reasons.push({ signal: "bad-client-data", effect: -20, detail: "the browser signals were sent but are unreadable" });
  }

  // 4. Proof of work.
  if (input.pow != null) {
    if (!options.powSecret) throw new TypeError("Pass options.powSecret to check proof of work");
    const check = await verifySolution(input.pow, options.powSecret);
    reasons.push(check.ok ? { signal: "proof-of-work", effect: 15, detail: check.reason } : { signal: "bad-proof-of-work", effect: -30, detail: check.reason });
  }

  const score = clamp(50 + reasons.reduce((sum, r) => sum + r.effect, 0));
  const verdict: Verdict = score < 30 ? "likely-bot" : score < 65 ? "uncertain" : "likely-human";
  return { score, verdict, reasons, bot };
}
