# Changelog

## 1.0.1 (2026-12-02)

- README: logo and screenshot.

## 1.0.0 (2026-12-02)

First release.

- `assess()`: a 0–100 likely-human score with reasons, and a verdict (`bot`, `likely-bot`, `uncertain`, `likely-human`).
- Bot check with trustbot: any request naming a known bot is a bot, real or fake.
- Header signals: automation tools, and missing headers every real browser sends (Accept-Language, Sec-Fetch-*, Sec-CH-UA).
- Browser signals in `@trustbot/ishuman/client` (4 KB): webdriver, headless flags, and trusted input events.
- Proof of work: `createChallenge()`, `solveChallenge()` and `verifySolution()`, signed with your secret and expiring.
