// The signals, each with its effect on the score. Positive means "more like a person".

export interface Reason {
  /** A stable id, e.g. "automation-tool". */
  signal: string;
  /** Points added to (or taken from) the score. */
  effect: number;
  /** A short explanation, for logs. */
  detail: string;
}

/** What the browser reports, collected by `@trustbot/ishuman/client`. Anyone can forge it: it catches lazy automation, it doesn't prove anything. */
export interface ClientSignals {
  v: 1;
  userAgent: string;
  webdriver: boolean | null;
  languages: number;
  plugins: number;
  /** `window.chrome` exists. Real Chrome has it; some headless setups don't. */
  chromeObject: boolean;
  /** `navigator.userAgentData.brands` mentions HeadlessChrome. */
  headlessBrand: boolean;
  outerWidth: number;
  outerHeight: number;
  /** Real pointer, key, touch and scroll events since the page loaded. */
  interactions: { pointer: number; key: number; touch: number; scroll: number };
  /** Milliseconds from page load to when the signals were read. */
  elapsed: number;
}

type HeaderGetter = (name: string) => string | undefined;

// Tools and libraries that announce themselves. Generic "bot", "crawler", "spider" too.
const AUTOMATION = [
  ["HeadlessChrome", /HeadlessChrome/i],
  ["PhantomJS", /PhantomJS/i],
  ["curl", /^curl\//i],
  ["Wget", /^Wget\//i],
  ["python-requests", /python-requests/i],
  ["Python urllib", /Python-urllib/i],
  ["aiohttp", /aiohttp/i],
  ["httpx", /python-httpx/i],
  ["Scrapy", /Scrapy/i],
  ["Go", /Go-http-client/i],
  ["Java", /^Java\/|Apache-HttpClient/i],
  ["OkHttp", /okhttp/i],
  ["axios", /^axios\//i],
  ["node-fetch", /node-fetch/i],
  ["undici", /^undici/i],
  ["Node.js", /^node$/i],
  ["Deno", /^Deno\//i],
  ["Bun", /^Bun\//i],
  ["libwww-perl", /libwww-perl/i],
  ["HTTPie", /HTTPie/i],
  ["Postman", /PostmanRuntime/i],
  ["Insomnia", /^insomnia/i],
  // "Googlebot/2.1" or "my bot", but not a phone model like "CUBOT X30".
  ["a bot", /\bbot\b|[a-z]bot\/|crawler|spider|scraper/i],
] as const;

export function automationTool(userAgent: string): string | undefined {
  for (const [name, re] of AUTOMATION) if (re.test(userAgent)) return name;
  return undefined;
}

interface Browser {
  name: "chromium" | "firefox" | "safari";
  major: number;
}

export function browserOf(ua: string): Browser | undefined {
  if (/CriOS|FxiOS|EdgiOS/.test(ua)) {
    const m = /Version\/(\d+)|OS (\d+)_/.exec(ua);
    return { name: "safari", major: Number(m?.[1] ?? m?.[2] ?? 0) }; // every iOS browser is WebKit
  }
  let m = /Chrome\/(\d+)/.exec(ua);
  if (m) return { name: "chromium", major: Number(m[1]) };
  m = /Firefox\/(\d+)/.exec(ua);
  if (m) return { name: "firefox", major: Number(m[1]) };
  m = /Version\/(\d+)[.\d]* (?:Mobile\/\S+ )?Safari\//.exec(ua);
  if (m) return { name: "safari", major: Number(m[1]) };
  return undefined;
}

/** Signals from the request headers alone. */
export function headerSignals(get: HeaderGetter, secure: boolean): { reasons: Reason[]; tool?: string } {
  const reasons: Reason[] = [];
  const ua = get("user-agent")?.trim() ?? "";
  if (!ua) return { reasons: [{ signal: "no-user-agent", effect: -45, detail: "no User-Agent header: browsers always send one" }] };

  const tool = automationTool(ua) ?? (/HeadlessChrome/i.test(get("sec-ch-ua") ?? "") ? "HeadlessChrome" : undefined);
  if (tool) return { tool, reasons: [{ signal: "automation-tool", effect: -60, detail: `the User-Agent says it's ${tool}` }] };

  const browser = browserOf(ua);
  if (!browser) {
    reasons.push({ signal: "unknown-client", effect: -15, detail: "the User-Agent isn't a recognisable browser" });
    return { reasons };
  }

  let missing = 0;
  if (!get("accept-language")) {
    missing++;
    reasons.push({ signal: "no-accept-language", effect: -20, detail: "no Accept-Language header: browsers send one" });
  }
  if (!get("accept")) {
    missing++;
    reasons.push({ signal: "no-accept", effect: -10, detail: "no Accept header: browsers send one" });
  }
  const fetchMetadata =
    (browser.name === "chromium" && browser.major >= 80) || (browser.name === "firefox" && browser.major >= 90) || (browser.name === "safari" && browser.major >= 17);
  if (fetchMetadata && !get("sec-fetch-mode")) {
    missing++;
    reasons.push({ signal: "no-fetch-metadata", effect: -15, detail: `no Sec-Fetch-* headers, which ${browser.name} ${browser.major} sends` });
  }
  if (secure && browser.name === "chromium" && browser.major >= 90 && !get("sec-ch-ua")) {
    missing++;
    reasons.push({ signal: "no-client-hints", effect: -15, detail: `no Sec-CH-UA header, which Chrome ${browser.major} sends over HTTPS` });
  }
  if (!missing) reasons.push({ signal: "browser-headers", effect: 10, detail: `headers look like ${browser.name} ${browser.major}` });
  return { reasons };
}

/** Signals from what the browser reported. */
export function clientSignals(c: ClientSignals, serverUserAgent: string | undefined): Reason[] {
  const reasons: Reason[] = [];
  if (c.webdriver) reasons.push({ signal: "webdriver", effect: -50, detail: "navigator.webdriver is true: the browser is automated" });
  if (c.headlessBrand || /HeadlessChrome/i.test(c.userAgent)) reasons.push({ signal: "headless", effect: -50, detail: "the browser reports itself as HeadlessChrome" });
  if (serverUserAgent && c.userAgent !== serverUserAgent) reasons.push({ signal: "user-agent-mismatch", effect: -25, detail: "the page saw a different User-Agent than the server" });
  if (c.languages === 0) reasons.push({ signal: "no-languages", effect: -10, detail: "navigator.languages is empty" });
  if (c.outerWidth === 0 || c.outerHeight === 0) reasons.push({ signal: "no-window", effect: -15, detail: "the window has no size, as in headless browsers" });
  const browser = browserOf(c.userAgent);
  if (browser?.name === "chromium" && !/Mobile|Android/.test(c.userAgent) && !c.chromeObject) {
    reasons.push({ signal: "no-chrome-object", effect: -10, detail: "says it's Chrome, but window.chrome is missing" });
  }
  const i = c.interactions;
  const moved = i.pointer + i.key + i.touch + i.scroll;
  if (moved > 0) reasons.push({ signal: "interaction", effect: 15, detail: `${moved} real input events (mouse, keys, touch or scroll)` });
  else if (c.elapsed < 1500) reasons.push({ signal: "instant", effect: -15, detail: `no input events, and acted ${c.elapsed} ms after the page loaded` });
  if (!reasons.some((r) => r.effect < 0)) reasons.push({ signal: "clean-browser", effect: 10, detail: "the browser shows no automation flags" });
  return reasons;
}

/** Read signals sent by the client, as an object or the string `encode()` produced. */
export function decodeClient(value: unknown): ClientSignals | undefined {
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(atob(v));
    } catch {
      return undefined;
    }
  }
  const c = v as Partial<ClientSignals> | null;
  if (!c || c.v !== 1 || typeof c.userAgent !== "string" || typeof c.interactions !== "object" || c.interactions === null) return undefined;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : 0);
  return {
    v: 1,
    userAgent: c.userAgent.slice(0, 512),
    webdriver: typeof c.webdriver === "boolean" ? c.webdriver : null,
    languages: n(c.languages),
    plugins: n(c.plugins),
    chromeObject: c.chromeObject === true,
    headlessBrand: c.headlessBrand === true,
    outerWidth: n(c.outerWidth),
    outerHeight: n(c.outerHeight),
    interactions: { pointer: n(c.interactions.pointer), key: n(c.interactions.key), touch: n(c.interactions.touch), scroll: n(c.interactions.scroll) },
    elapsed: n(c.elapsed),
  };
}
