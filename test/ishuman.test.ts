import { clearCache } from "trustbot";
import { beforeEach, describe, expect, it } from "vitest";
import { readSignals } from "../src/client.js";
import { assess, automationTool, createChallenge, decodeClient, encodeSolution, solveChallenge, verifySolution, type ClientSignals } from "../src/index.js";

const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CHROME = {
  "user-agent": CHROME_UA,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-IN,en;q=0.9",
  "sec-ch-ua": '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
  "sec-fetch-site": "none",
};
const SAFARI = {
  "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  accept: "text/html",
  "accept-language": "en-GB",
  "sec-fetch-mode": "navigate",
};
const URL_ = "https://example.com/signup";
const req = (headers: Record<string, string>) => new Request(URL_, { headers });
const offline = (async () => new Response("", { status: 503 })) as typeof fetch;

const client = (over: Partial<ClientSignals> = {}): ClientSignals => ({
  v: 1,
  userAgent: CHROME_UA,
  webdriver: false,
  languages: 2,
  plugins: 5,
  chromeObject: true,
  headlessBrand: false,
  outerWidth: 1280,
  outerHeight: 800,
  interactions: { pointer: 40, key: 12, touch: 0, scroll: 3 },
  elapsed: 9000,
  ...over,
});

const signals = (a: { reasons: { signal: string }[] }) => a.reasons.map((r) => r.signal);

beforeEach(() => clearCache());

describe("headers", () => {
  it("a real browser is uncertain from headers alone", async () => {
    for (const h of [CHROME, SAFARI]) {
      const a = await assess({ request: req(h) });
      expect(a).toMatchObject({ verdict: "uncertain", score: 60 });
      expect(signals(a)).toEqual(["browser-headers"]);
    }
  });

  it("tools that announce themselves are bots", async () => {
    for (const ua of ["curl/8.6.0", "python-requests/2.32", "Go-http-client/2.0", "axios/1.7.2", "Scrapy/2.11", "PostmanRuntime/7.39"]) {
      const a = await assess({ request: req({ "user-agent": ua }) });
      expect(a.verdict, ua).toBe("bot");
      expect(a.score).toBe(0);
    }
    const headless = await assess({ request: req({ ...CHROME, "user-agent": CHROME_UA.replace("Chrome/", "HeadlessChrome/") }) });
    expect(headless.verdict).toBe("bot");
  });

  it("doesn't mistake a phone model for a bot", () => {
    expect(automationTool("Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36")).toBeUndefined();
    expect(automationTool("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe("a bot");
  });

  it("a browser User-Agent without browser headers is a likely bot", async () => {
    const a = await assess({ request: req({ "user-agent": CHROME_UA }) });
    expect(a.verdict).toBe("likely-bot");
    expect(signals(a)).toEqual(["no-accept-language", "no-accept", "no-fetch-metadata", "no-client-hints"]);
  });

  it("only expects client hints over HTTPS, and handles plain header objects", async () => {
    const { "sec-ch-ua": _, ...noHints } = CHROME;
    expect((await assess({ headers: noHints, url: "http://localhost:3000/" })).verdict).toBe("uncertain");
    expect(signals(await assess({ headers: noHints, url: URL_ }))).toContain("no-client-hints");
    expect((await assess({ headers: {} })).reasons[0]?.signal).toBe("no-user-agent");
  });
});

describe("bots, via trustbot", () => {
  it("a fake GPTBot is a bot", async () => {
    const a = await assess({ request: req({ "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2)" }), ip: "203.0.113.9" }, { trustbot: { fetch: offline } });
    expect(a).toMatchObject({ verdict: "bot", score: 0 });
    expect(a.bot?.verdict).toBe("spoofed");
    expect(a.reasons[0]?.detail).toContain("a fake GPTBot");
  });

  it("a real GPTBot is a bot too", async () => {
    const a = await assess({ request: req({ "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2)" }), ip: "20.171.206.12" }, { trustbot: { offline: true } });
    expect(a.verdict).toBe("bot");
    expect(a.bot?.verdict).toBe("verified");
  });

  it("a browser passes through the bot check", async () => {
    const a = await assess({ request: req(CHROME), ip: "203.0.113.9" });
    expect(a.bot?.verdict).toBe("not-a-bot");
    expect(a.verdict).toBe("uncertain");
  });
});

describe("browser signals", () => {
  it("a person who moved, typed and scrolled is likely human", async () => {
    const a = await assess({ request: req(CHROME), client: client() });
    expect(a.verdict).toBe("likely-human");
    expect(a.score).toBe(85);
  });

  it("catches webdriver, headless and a swapped User-Agent", async () => {
    expect((await assess({ request: req(CHROME), client: client({ webdriver: true }) })).verdict).toBe("likely-bot");
    expect(signals(await assess({ request: req(CHROME), client: client({ headlessBrand: true }) }))).toContain("headless");
    expect(signals(await assess({ request: req(CHROME), client: client({ userAgent: "something else" }) }))).toContain("user-agent-mismatch");
  });

  it("no input at all and an instant submit counts against it", async () => {
    const a = await assess({ request: req(CHROME), client: client({ interactions: { pointer: 0, key: 0, touch: 0, scroll: 0 }, elapsed: 300 }) });
    expect(signals(a)).toContain("instant");
    expect(a.verdict).toBe("uncertain");
  });

  it("reads the encoded form and rejects junk", async () => {
    const encoded = btoa(JSON.stringify(client()));
    expect(decodeClient(encoded)).toEqual(client());
    expect(decodeClient("not base64 json")).toBeUndefined();
    expect(decodeClient({ v: 2 })).toBeUndefined();
    expect(signals(await assess({ request: req(CHROME), client: "garbage" }))).toContain("bad-client-data");
    // Numbers are sanitised.
    expect(decodeClient({ ...client(), languages: -5, elapsed: "x" })?.languages).toBe(0);
  });

  it("readSignals reads a browser environment", () => {
    const s = readSignals(
      { navigator: { userAgent: CHROME_UA, webdriver: false, languages: ["en", "hi"], userAgentData: { brands: [{ brand: "Google Chrome" }] } }, window: { chrome: {}, outerWidth: 1, outerHeight: 2 } },
      { pointer: 1, key: 0, touch: 0, scroll: 0 },
      1234.6,
    );
    expect(s).toMatchObject({ webdriver: false, languages: 2, chromeObject: true, headlessBrand: false, elapsed: 1235 });
  });
});

describe("proof of work", () => {
  const SECRET = "a-test-secret-of-32-characters!!";

  it("round-trips: create, solve, verify", async () => {
    const challenge = await createChallenge(SECRET, { maxNumber: 2000 });
    const solution = await solveChallenge(challenge);
    expect(await verifySolution(solution, SECRET)).toEqual({ ok: true, reason: "solved a proof-of-work challenge" });
    expect((await verifySolution(encodeSolution(solution), SECRET)).ok).toBe(true);
    const a = await assess({ request: req(CHROME), client: client(), pow: encodeSolution(solution) }, { powSecret: SECRET });
    expect(a.score).toBe(100);
  });

  it("rejects wrong answers, other secrets, forged and expired challenges", async () => {
    const challenge = await createChallenge(SECRET, { maxNumber: 2000 });
    const solution = await solveChallenge(challenge);
    expect((await verifySolution({ ...solution, number: solution.number + 1 }, SECRET)).reason).toBe("the proof of work is wrong");
    expect((await verifySolution(solution, "another-secret-of-32-characters!")).reason).toContain("wasn't issued");
    const forged = { ...solution, salt: solution.salt.replace(/expires=\d+/, "expires=9999999999") };
    expect((await verifySolution(forged, SECRET)).ok).toBe(false);
    const old = await createChallenge(SECRET, { maxNumber: 10, expiresIn: -1 });
    expect((await verifySolution(await solveChallenge(old), SECRET)).reason).toContain("expired");
    expect((await verifySolution("%%%", SECRET)).ok).toBe(false);
    expect(signals(await assess({ request: req(CHROME), pow: "%%%" }, { powSecret: SECRET }))).toContain("bad-proof-of-work");
  });

  it("requires a real secret", async () => {
    await expect(createChallenge("short")).rejects.toThrow(/16 characters/);
    await expect(assess({ request: req(CHROME), pow: "x" })).rejects.toThrow(/powSecret/);
  });
});

describe("sha256", () => {
  it("matches WebCrypto on every length around block boundaries, and on Unicode", async () => {
    const { sha256HexSync } = await import("../src/sha256.js");
    const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
    const inputs = ["", "abc", "नमस्ते 🌏", "x".repeat(1000)];
    for (let n = 0; n <= 130; n++) inputs.push("a".repeat(n));
    for (const s of inputs) expect(sha256HexSync(s), `length ${s.length}`).toBe(hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
    expect(sha256HexSync("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("solves the default difficulty quickly", async () => {
    const challenge = await createChallenge("a-test-secret-of-32-characters!!");
    const solution = await solveChallenge({ ...challenge });
    expect((await verifySolution(solution, "a-test-secret-of-32-characters!!")).ok).toBe(true);
    expect(solution.took).toBeLessThan(3000);
  });
});
