# Amazon Order Extractor: project brief

## 1. Summary

- **Name:** Amazon Order Extractor (CLI command `amazon-extract`)
- **What it is:** A command-line tool that signs in to your own Amazon account through your own Chrome window and exports your orders, line items, totals and invoices to CSV, JSON, PDF and an offline HTML report. For anyone who needs their Amazon purchase history as data: budgeting, taxes, expense reports, warranty records.
- **Version:** 1.0.0 (`package.json`)
- **Measured:** 14 December 2026
- **Status:** Open source (Apache-2.0), public GitHub repository. Not published to npm.
- **Links:** Source: https://github.com/sirforce/amazon-order-extractor

## 2. Why it exists

Amazon does not give a usable export of order history with item-level prices, tax, refunds and invoices. Getting that means clicking through order pages one at a time. The tool does that clicking in a real, signed-in browser and turns the result into spreadsheets and files, without the tool ever seeing the password. (The repo has no written statement of motive from Brent; this is what the README and code show it is for.)

## 3. Features and capabilities

**Choosing what to export**
- Date scope: one year, several years, every year on the account (discovered automatically), the last N months, an explicit from/to date range, or a capped sample of the N most recent orders.
- Order types: physical orders, digital orders (legacy and current endpoints, can be turned off), and the separate item-details pages Amazon uses for grocery and some multi-item orders.
- Regional sites: amazon.com by default; other Amazon domains (UK, Canada, Germany, France, Spain, Italy, Japan, India and others) with locale-aware date parsing and currency detection.

**What it captures**
- Per order: order ID, date, recipient, total, shipping, shipping refunds, tax (US sales tax, VAT, GST/HST, PST/RST/QST), gift card, Subscribe & Save discount, refunds, payment methods, delivery status and tracking links.
- Per item: description, ASIN, quantity, unit price, line total, product link and shipment status.

**Invoices**
- Saves each order's invoice as PDF, HTML or both. Uses Amazon's PDF when one is served; otherwise prints Amazon's printable invoice page to PDF through the Chrome DevTools Protocol, falling back to HTML.
- Re-runs skip invoices already saved unless forced. A link-only mode skips downloads and still exports invoice URLs.

**Outputs**
- `orders.csv`: one row per order with financial columns and links, plus a totals row (fixed values, or live `=SUBTOTAL()` formulas for Excel and Google Sheets). UTF-8 with BOM so Excel opens it cleanly.
- `items.csv`: one row per line item, with a totals row.
- `orders.json`: everything, nested orders → shipments → items, with run metadata, summary totals and a per-year breakdown.
- `report.html`: a single self-contained offline page with total cards, Orders and Items tabs, search (order ID, item, ASIN, recipient, card), year filter, sorting, print styling, and links to Amazon pages and the locally saved invoices.

**Sign-in and resilience**
- No credential handling: you sign in yourself in a Chrome window the tool opens (2FA and passkeys work). The session stays in a local, git-ignored browser profile.
- If Amazon asks for sign-in, MFA or a CAPTCHA mid-run, the tool pauses in the terminal until you finish it in the browser, then carries on.
- Only contacts the `--site` domain: every page load and fetch is checked against it (the site's host and its subdomains, so `amazon.com` and `smile.amazon.com` for the default). Links to other sites are skipped, and a request that redirects off the site is discarded. Unit-tested, and confirmed in a live run on 14 Dec 2026: nothing was blocked, and every order list, order page and invoice loaded.
- Requests run as in-page `fetch()` calls inside the signed-in browser, with fallback to normal page navigation, retries on empty pages, early stop once past the requested date range, and an adjustable delay between requests.

- Order totals are the full cost of the order, including any part paid by gift card. Amazon's own "Grand Total" (what was left to pay after gift cards) is kept as `amountCharged` in the JSON. Free orders, and orders a promotion made free, stay at $0.00.

**Gift card totals fixed (14 Dec 2026):** a live run of 60 days on amazon.com showed $0.00 totals for orders paid by gift card, because Amazon's Grand Total is the amount after gift cards. The fix was confirmed by a second live run the same day: every gift card order now shows its full cost, matching items, tax and shipping, and the only $0.00 orders left are ones Amazon itself shows as costing nothing.

None of these are marked experimental in the repo. Scraping depends on Amazon's page layouts, which change; the parsers carry several fallback strategies for that reason, and tests cover 2024–2026 layouts.

## 4. Numbers

| Measure | Value |
| --- | --- |
| JavaScript | 3,594 lines in 8 files, of which 519 lines are tests |
| Tests | 18 unit tests (18 passed, 0 failures, `npm test`, 14 Dec 2026); no UI tests; plus two live runs against Amazon (see section 7) |
| Commits | 7 (8–14 Dec 2026), measured at commit c4998d1 plus this brief |
| Releases | None tagged; no changelog |
| Documentation | README, 165 lines |
| Runtime dependencies | 3 (`playwright-core`, `jsdom`, `moment`) |

Lines are physical lines, blanks and comments included, in files git tracks; test counts are test functions found by pattern, here confirmed by a test run.

## 5. Types of code

- **JavaScript (Node.js, ES modules):** all of it. `cli.js` parses options; `scraper.js` drives the browser, pagination, sign-in pauses and invoice downloads; `parsers.js` (the largest file, about 1,000 lines) turns Amazon's pages into data with layered XPath/DOM strategies; `exporters.js` builds the totals, CSVs, JSON and HTML report; `utils.js` handles currency, dates, URLs and ASINs.
- **Tests:** Node's built-in test runner, run against saved HTML fragments, so no browser or Amazon account is needed.

## 6. Architecture

```
terminal (amazon-extract)
   │ options
   ▼
cli.js ──► scraper.js ── Playwright ──► your local Chrome (persistent profile, you sign in)
                │                              │ in-page fetch() with your session
                │◄──────── order list / detail / invoice HTML ──┘
                ▼
           parsers.js (jsdom + XPath, multi-layout fallbacks)
                ▼
           exporters.js ──► output/: orders.csv, items.csv, orders.json,
                                     report.html, invoices/*.pdf|html
```

- Frameworks: `playwright-core` (drives an installed Chrome; no bundled browser), `jsdom` (parsing), `moment` (multi-locale dates), Node's `parseArgs` and `node:test`.
- Outside services: only Amazon, reached through the user's own browser session.
- Storage: everything stays on the user's machine in `output/` and `.chrome-profile/`, both git-ignored. Nothing is sent to any third party.

## 7. How it was built

- Written in one initial commit on 8 December 2026: the whole tool, tests and README together.
- The URL templates and extraction strategies are adapted from Philip Mulcahy's open-source Azad Chrome extension (Apache-2.0), credited in the README. This project reworks that approach as a standalone CLI with file exports.
- Notable decisions: never touch credentials (drive the user's own browser instead); fetch from inside the page so Amazon sees an ordinary session; keep several parsing strategies per field so old and new layouts both work; make runs resumable; keep the report a single offline file.
- Testing: 18 unit tests over currency and date parsing, sign-in detection, 2024–2026 order-page layouts (including a nested-CSS case that broke jsdom), summary arithmetic, CSV escaping and formulas, JSON, the HTML report, the check that keeps requests on the `--site` domain, and gift card totals. On 14 Dec 2026 Brent ran it twice on 60 days of his own orders: the first run confirmed the site check and found the gift card total bug, and the second confirmed the fix.
- AI: the repo does not record how AI was used in building it, and the tool itself uses no AI. Brent to confirm (section 12).

## 8. Changelog

No changelog and no tagged releases. Version 1.0.0 is the initial commit of 8 December 2026.

## 9. What's planned

No roadmap in the repo.

Docs and code agree: every README feature checked (all-years discovery, digital orders, item-details pages, `=SUBTOTAL()` totals, printToPDF fallback, verification pause, in-page fetch) is in the code.

## 10. Media

No screenshots, recordings or capture script in the repo. A real run would show Brent's own orders, so any screenshot of `report.html` or the CSVs needs demo data. A terminal demo (the `terminal-demo-video` skill) running `amazon-extract --help` or `npm test` would show the tool without personal data.

## 11. What changed since the last brief

- **Requests restricted to the `--site` domain** (commit 60ddf71), confirmed in a live run of 60 days on 14 Dec 2026, with no requests blocked. The page can now say the tool only contacts Amazon. Chrome's own contact with Google is outside the tool and isn't affected.
- **Gift card totals fixed** (commit c4998d1) and confirmed in a second live run: orders paid by gift card now count at their full cost. The page's known-issue note can come off.
- **Correction to the earlier note:** of the 10 orders at $0.00, 7 were the gift card bug and 3 were genuinely free.
- **Licensed under Apache-2.0**, with a NOTICE crediting Azad (commit d07eff7).
- **Numbers:** 3,594 lines (519 of them tests), 18 tests (was 13 at the first brief), 7 commits.

## 12. Not for the public page

- **Left out:** the live run's order data (counts, amounts, order IDs) is Brent's own purchase history and is not in this brief. Nothing private was found in the repo. No real order data, profile or output is tracked (all git-ignored).
- **License (decided):** Apache-2.0 for the whole repo, with a NOTICE crediting Azad. Added 14 Dec 2026.
- **Amazon wording (decided):** described as a personal tool for exporting your own order data, with a "Not affiliated with or endorsed by Amazon" line and no Amazon logo or styling.
- **AI (decided):** the page does not say how AI was used.
- **Media (decided):** a terminal clip in the site's colours showing `--help` and the tests, with no order data, made by the website session.
