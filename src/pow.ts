import { sha256HexSync } from "./sha256.js";

// Proof of work: the browser must find a number whose SHA-256 (with a random salt) matches the
// challenge. Cheap for one visitor (a fraction of a second), expensive for a bot sending thousands
// of requests. The challenge is signed with your secret, so it can't be forged, and expires.

export interface Challenge {
  algorithm: "SHA-256";
  /** Hex SHA-256 of `salt + number`. */
  challenge: string;
  /** The number is somewhere in 0…maxNumber: higher means more work. */
  maxNumber: number;
  /** Random, and carries the expiry time: "<hex>?expires=<unix seconds>". */
  salt: string;
  /** Hex HMAC-SHA256 of `challenge` with your secret. */
  signature: string;
}

export interface Solution extends Challenge {
  number: number;
  /** How long solving took in the browser, in milliseconds. Informational only. */
  took?: number;
}


const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Hex SHA-256 of a string. Synchronous, so solving tens of thousands of them stays fast. */
export function sha256Hex(text: string): string {
  return sha256HexSync(text);
}

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface ChallengeOptions {
  /** Upper bound of the hidden number. Default 50 000: about 0.1–0.5 s in a browser. */
  maxNumber?: number;
  /** Seconds until the challenge expires. Default 600. */
  expiresIn?: number;
}

/** Creates a challenge on your server. Send it to the browser, which solves it with `solveChallenge`. */
export async function createChallenge(secret: string, options: ChallengeOptions = {}): Promise<Challenge> {
  if (!secret || secret.length < 16) throw new TypeError("Use a secret of at least 16 characters, from an environment variable");
  const maxNumber = options.maxNumber ?? 50_000;
  const expires = Math.floor(Date.now() / 1000) + (options.expiresIn ?? 600);
  const random = hex(crypto.getRandomValues(new Uint8Array(12)).buffer as ArrayBuffer);
  const salt = `${random}?expires=${expires}`;
  const number = crypto.getRandomValues(new Uint32Array(1))[0]! % (maxNumber + 1);
  const challenge = sha256Hex(salt + number);
  return { algorithm: "SHA-256", challenge, maxNumber, salt, signature: await hmacHex(secret, challenge) };
}

/**
 * Solves a challenge. Runs in the browser (any page, HTTPS or not) or on a server. It pauses
 * briefly every few thousand hashes so the page stays responsive.
 */
export async function solveChallenge(c: Challenge): Promise<Solution> {
  const start = Date.now();
  for (let n = 0; n <= c.maxNumber; n++) {
    if (sha256Hex(c.salt + n) === c.challenge) return { ...c, number: n, took: Date.now() - start };
    if (n % 5000 === 4999) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("No solution: the challenge is invalid");
}

export interface SolutionCheck {
  ok: boolean;
  reason: string;
}

/**
 * Checks a solution on your server. It must be signed with your secret, unexpired, and correct.
 * A solution can be replayed until it expires: to stop that, remember `solution.salt` once used.
 */
export async function verifySolution(solution: Solution | string, secret: string): Promise<SolutionCheck> {
  let s: Solution;
  try {
    s = typeof solution === "string" ? (JSON.parse(atob(solution)) as Solution) : solution;
  } catch {
    return { ok: false, reason: "the proof of work isn't readable" };
  }
  if (!s || s.algorithm !== "SHA-256" || typeof s.salt !== "string" || typeof s.challenge !== "string" || typeof s.signature !== "string" || !Number.isInteger(s.number)) {
    return { ok: false, reason: "the proof of work is malformed" };
  }
  const expires = Number(/[?&]expires=(\d+)/.exec(s.salt)?.[1]);
  if (!expires || expires < Date.now() / 1000) return { ok: false, reason: "the proof of work has expired" };
  if (!sameText(await hmacHex(secret, s.challenge), s.signature)) return { ok: false, reason: "the proof of work wasn't issued by this server" };
  if (sha256Hex(s.salt + s.number) !== s.challenge) return { ok: false, reason: "the proof of work is wrong" };
  return { ok: true, reason: "solved a proof-of-work challenge" };
}

/** A solution as a compact string, for a form field or header. */
export function encodeSolution(solution: Solution): string {
  return btoa(JSON.stringify(solution));
}
