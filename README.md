<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ckgiri/trustbot-ishuman/main/docs/logo-dark.svg">
    <img src="https://raw.githubusercontent.com/ckgiri/trustbot-ishuman/main/docs/logo.svg" alt="@trustbot/ishuman" width="480">
  </picture>
</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/@trustbot/ishuman"><img src="https://img.shields.io/npm/v/@trustbot/ishuman" alt="npm version"></a>
  <a href="https://github.com/ckgiri/trustbot-ishuman/actions/workflows/ci.yml"><img src="https://github.com/ckgiri/trustbot-ishuman/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ckgiri/trustbot-ishuman/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/@trustbot/ishuman" alt="MIT license"></a>
</p>

**Is that visitor human?** A score from 0 to 100, with the reasons behind it, for sign-up forms, comments, checkouts and APIs. No CAPTCHA, no tracking cookies, no third-party service.

<p align="center">
  <img src="https://raw.githubusercontent.com/ckgiri/trustbot-ishuman/main/docs/code.png" alt="assess() results for three visitors: a person in Chrome scored likely-human 85, a script with a copied Chrome User-Agent scored likely-bot, and python-requests scored bot" width="820">
</p>

```js
import { assess } from "@trustbot/ishuman";

const { verdict, score, reasons } = await assess({ request, ip, client: form.get("ishuman") });
// verdict: "likely-human", score: 85
// reasons: browser headers look like chromium 131 (+10), 55 real input events (+15), …
```

It combines checks you can actually make:

1. **Known bots, checked by [trustbot](https://github.com/ckgiri/trustbot).** A request naming GPTBot, Googlebot or any of 40 others is a bot, real or fake.
2. **Request headers.** `curl`, `python-requests`, HeadlessChrome and friends announce themselves. Scripts that copy a Chrome User-Agent usually forget the headers Chrome always sends.
3. **Browser signals (optional, 4 KB).** `navigator.webdriver`, headless flags, and whether a real mouse, keyboard, touch or scroll event ever happened.
4. **Proof of work (optional).** The browser spends a fraction of a second on a puzzle signed by your server. Nothing for one person, costly for a bot sending thousands.

```bash
npm install @trustbot/ishuman
```

## Honest by design

No tool can prove a visitor is human, and this one doesn't pretend to:

- There's no "human" verdict. The best you get is **`likely-human`**.
- Headers alone usually give **`uncertain`**: a careful bot can copy every header. Add the browser signals and proof of work for a real answer.
- Browser signals can be forged by someone who reads this code. They catch the large majority of automation, which doesn't bother, not a determined attacker.
- Every verdict comes with its **reasons**, so you can log them, tune them, and explain a block.

Use it to decide *how much friction* to add (let through, ask for an email confirmation, rate-limit, block), not as a lock.

## Verdicts

| Verdict | Score | Typical cause | Suggested action |
|---|---|---|---|
| `bot` | 0 | A known bot (trustbot), or a tool like curl, python-requests or HeadlessChrome | Block, or serve the bot version |
| `likely-bot` | 0–29 | A browser User-Agent without browser headers, `navigator.webdriver`, a failed proof of work | Block or challenge |
| `uncertain` | 30–64 | Normal from headers alone; or mixed signals | Allow with limits, or add a check |
| `likely-human` | 65–100 | Real browser headers, real input events, solved proof of work | Allow |

## Use it

### 1. Server only (no page changes)

```ts
import { assess } from "@trustbot/ishuman";

export async function POST(request: Request) {
  const ip = request.headers.get("x-real-ip") ?? ""; // your platform's client IP
  const { verdict, reasons } = await assess({ request, ip });
  if (verdict === "bot" || verdict === "likely-bot") {
    console.log("blocked", reasons);
    return new Response("Please try again from a browser", { status: 403 });
  }
  // …
}
```

This catches tools and careless scripts. A good browser lands on `uncertain`, which is expected.

### 2. Add browser signals (recommended)

In the page, start collecting when it loads and send the result with the form:

```js
import { collect } from "@trustbot/ishuman/client";

const signals = collect();
form.addEventListener("submit", () => {
  form.elements.ishuman.value = signals.encode(); // <input type="hidden" name="ishuman">
});
```

On the server:

```ts
const form = await request.formData();
const { verdict } = await assess({ request, ip, client: form.get("ishuman") as string });
```

A person who moved the mouse, typed or scrolled now scores `likely-human`.

### 3. Add proof of work (strongest)

```ts
// Server: hand out a challenge (e.g. GET /api/challenge)
import { createChallenge } from "@trustbot/ishuman";
return Response.json(await createChallenge(process.env.POW_SECRET!));
```

```js
// Browser: solve it before submitting
import { solveChallenge, encodeSolution } from "@trustbot/ishuman/client";
const challenge = await (await fetch("/api/challenge")).json();
form.elements.pow.value = encodeSolution(await solveChallenge(challenge));
```

```ts
// Server: check it as part of the assessment
const { verdict } = await assess(
  { request, ip, client: form.get("ishuman") as string, pow: form.get("pow") as string },
  { powSecret: process.env.POW_SECRET },
);
```

Challenges are signed with your secret, expire after 10 minutes, and take about 0.1–0.5 s to solve (`maxNumber` changes that). A solution can be reused until it expires; to stop that, remember each `salt` you've accepted.

## Signals and scores

The score starts at 50 and each signal adds or subtracts:

| Signal | Effect | |
|---|---|---|
| `bot-verified`, `bot-spoofed`, `bot-unverifiable` | → 0 | trustbot: the request names a bot |
| `automation-tool` | → 0 | curl, Wget, python-requests, httpx, aiohttp, Scrapy, Go, Java, OkHttp, axios, node-fetch, undici, HeadlessChrome, PhantomJS, Postman… |
| `no-user-agent` | −45 | |
| `unknown-client` | −15 | A User-Agent that isn't a browser |
| `no-accept-language` / `no-accept` | −20 / −10 | Browsers always send these |
| `no-fetch-metadata` | −15 | Chrome 80+, Firefox 90+ and Safari 17+ send `Sec-Fetch-*` |
| `no-client-hints` | −15 | Chrome 90+ sends `Sec-CH-UA` over HTTPS |
| `browser-headers` | +10 | All of the above present |
| `webdriver` / `headless` | −50 | Browser signals |
| `user-agent-mismatch` | −25 | The page and the server saw different User-Agents |
| `no-window`, `no-chrome-object`, `no-languages` | −15, −10, −10 | Typical of headless browsers |
| `interaction` | +15 | Real (trusted) mouse, key, touch or scroll events |
| `instant` | −15 | No input at all, and acted within 1.5 s |
| `clean-browser` | +10 | No automation flags |
| `proof-of-work` / `bad-proof-of-work` | +15 / −30 | |

## API

| | |
|---|---|
| `assess(input, options?)` | `{ score, verdict, reasons, bot? }`. Input: `request` or `headers` + `url`, `ip`, `client`, `pow`. Options: `powSecret`, `trustbot` (passed to trustbot). |
| `createChallenge(secret, { maxNumber?, expiresIn? })` | A signed proof-of-work challenge |
| `verifySolution(solution, secret)` | `{ ok, reason }` |
| `decodeClient(value)`, `automationTool(userAgent)` | Helpers |
| `collect()` (client) | `{ read(), encode(), stop() }` |
| `solveChallenge(challenge)`, `encodeSolution()` (client) | Solve in the browser |

Server code runs in Node 20+, Deno, Bun, Cloudflare Workers and Vercel Edge. The client part runs in any modern browser and uses no network, cookies or storage.

## Related

- [trustbot](https://www.npmjs.com/package/trustbot): is that bot real? (used here for step 1)
- [@trustbot/sign](https://www.npmjs.com/package/@trustbot/sign): sign your own bot's requests
- [@trustbot/lists](https://www.npmjs.com/package/@trustbot/lists): known bots and their IP ranges as data

## License

MIT © CK Giri
