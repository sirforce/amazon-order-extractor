# Amazon Order, Item & Invoice Extractor

A standalone Node.js + Playwright CLI tool to extract and download Amazon orders, line items, invoices (PDF/HTML), clickable links, and financial totals from your Amazon account—without ever storing or handling your credentials.

## Features & Capabilities

### Order Discovery & Extraction
- **Flexible Date & Scope Filtering**: Extract by single year (`--year`), multiple years (`--years`), all available years automatically discovered from your account (`--all-years`), rolling month window (`--months`), explicit ISO date range (`--from` / `--to`), or a quick capped sample (`--limit`).
- **Physical, Digital & Grocery Orders**: Scrapes standard physical orders as well as legacy and modern Amazon digital order endpoints (can be toggled off with `--no-digital`), plus automatically fetches separate `/item-details` pages for grocery/Amazon Fresh/Whole Foods and multi-item orders.
- **Multi-Strategy DOM Parsing**: Uses resilient fallback XPath/DOM extraction strategies covering legacy layouts through 2026+ Amazon order cards and detail pages (including nested CSS stripping to avoid JSDOM CSSOM errors).
- **Rich Financial & Order Metadata**: Extracts order ID, ISO date, recipient, grand total, shipping/postage, shipping refunds, tax (US tax, VAT, GST/HST, PST/RST/QST), gift card amounts, Subscribe & Save discounts, refunds, payment methods (from order details and printable invoices), shipment delivery status, and tracking links.
- **Line-Item Detail & Price Breakdown**: Captures item descriptions, ASINs, quantities, unit prices, computed line totals, product URLs, and per-item shipment status.

### Invoice Downloading
- **PDF & HTML Capture**: Downloads invoices as PDF (`--invoice-format pdf`), HTML (`html`), or both (`both`). Uses direct PDF download when Amazon serves a PDF endpoint, and falls back to Chrome DevTools Protocol (`Page.printToPDF`) on Amazon's printable invoice summary page (with HTML fallback if PDF rendering fails).
- **Resumable Runs**: Automatically skips invoices already present in `output/invoices/` unless `--force` is passed.
- **Optional Link-Only Mode**: Pass `--no-invoices` to skip local file downloads while still exporting direct and printable Amazon invoice URLs (and still enriching missing payment info).

### Exports & Interactive Offline Report
- **`orders.csv`**: One row per order with itemized summary, financial columns, payment details, Amazon order/invoice URLs, local invoice path, and a totals row (either static values or live Excel/Google Sheets `=SUBTOTAL()` formulas via `--spreadsheet-formulas`). UTF-8 BOM encoded for clean Excel import.
- **`items.csv`**: Flattened line-item ledger with quantity, description, ASIN, unit price, line total, order total, delivery status, and clickable links, plus a totals row.
- **`orders.json`**: Complete structured export containing run `metadata`, aggregated `summary` totals + `byYear` breakdown, and nested `orders -> shipments / items`.
- **`report.html`**: Single self-contained offline HTML report featuring dynamic KPI cards, Orders & Items tabs, real-time search (order ID, item, ASIN, recipient, card), year filter, sorting (date/total), print-to-PDF styling, and clickable links to Amazon products, orders, Amazon invoices, and local downloaded invoice files.

### Privacy, Security & Resilience
- **Zero Credential Handling**: Launches your local Google Chrome (or custom Chromium/Brave/Edge via `--executable-path`) with a persistent local profile (`./.chrome-profile`, gitignored). You sign in directly in the browser with full support for 2FA and passkeys.
- **Interactive Auth & Verification Pause**: Detects Amazon sign-in redirects, MFA prompts, or verification/CAPTCHA checks mid-run and pauses in the terminal so you can complete them in the open browser window and resume seamlessly.
- **Session-Native Requests & Throttling**: Uses in-page authenticated `fetch()` with automatic fallback to interactive page navigation, empty-page retries, early pagination cutoff once past `--from`/`--months`, and configurable request pacing (`--delay`).
- **Multi-Region & International Formatting**: Defaults to `www.amazon.com` and supports international Amazon domains (`www.amazon.co.uk`, `www.amazon.ca`, `www.amazon.de`, `www.amazon.fr`, `www.amazon.es`, `www.amazon.it`, `www.amazon.co.jp`, `www.amazon.in`, etc.) with multi-locale date parsing and currency detection (`$`, `£`, `€`, `¥`, `₹`, CAD/AUD/USD/GBP/EUR).

---

## Project Details & Architecture

### Tech Stack
- **Runtime**: Node.js `>=18.0.0` (ES Modules, native `node:util` `parseArgs`, native `node:test` runner)
- **Browser Automation**: `playwright-core` (connects to locally installed Chrome/Chromium; no bundled browser download required)
- **HTML/XPath Parsing**: `jsdom`
- **Date Normalization**: `moment` (multi-locale Amazon date parsing)

### Project Structure

```text
amazon-order-extractor/
├── package.json              # Package metadata, scripts, and CLI bin ("amazon-extract")
├── src/
│   ├── cli.js                # CLI argument parsing, validation, and run summary output
│   ├── scraper.js            # Playwright browser lifecycle, pagination, auth guards, and PDF/HTML invoice downloads
│   ├── parsers.js            # Multi-strategy XPath/DOM parsers for order lists, details, items, shipments, and payments
│   ├── exporters.js          # Summary aggregation and generators for orders.csv, items.csv, orders.json, and report.html
│   └── utils.js              # Currency/date parsing, XPath helpers, URL builders, and ASIN extraction
└── test/
    ├── parsers.test.js       # Unit tests for currency/date utilities, auth detection, and 2024–2026 DOM layouts
    └── exporters.test.js     # Unit tests for summary math, CSV escaping/formulas, JSON, and HTML report output
```

---

## Requirements & Setup

- **Node.js 18+**
- **Google Chrome** installed locally (or any Chromium-based browser via `--executable-path <path>`)

```bash
npm install
```

## Quick Start

Start with a quick test on your 5 most recent orders:

```bash
npm run extract -- --limit 5
```

1. A Chrome window will open to Amazon's Order History page.
2. Sign in to your Amazon account in that Chrome window (your session is stored locally in `./.chrome-profile`, which is gitignored, so future runs stay signed in).
3. Press **Enter** in the terminal once logged in.
4. Open `./output/report.html` in your browser to browse orders, items, totals, and local invoice PDFs.

## Common Commands

```bash
# Current year (orders, items, totals, and PDF invoices)
npm run extract

# Last 3 months with Excel/Google Sheets =SUBTOTAL() formulas in CSV
npm run extract -- --months 3 --spreadsheet-formulas

# Specific year(s)
npm run extract -- --year 2026 --out ./output/2026
npm run extract -- --years 2025,2026 --out ./output/2025-2026

# Custom date range
npm run extract -- --from 2026-01-01 --to 2026-06-30

# All available years on your account
npm run extract -- --all-years --out ./output/all-years

# Save both PDF and HTML invoices
npm run extract -- --months 3 --invoice-format both

# Skip downloading local invoice files (faster, still exports Amazon invoice links)
npm run extract -- --months 3 --no-invoices

# Extract from another Amazon regional site
npm run extract -- --site www.amazon.co.uk --year 2026
```

## CLI Options Reference

| Option | Default | Description |
| --- | --- | --- |
| `--year <YYYY>` | Current year | Extract a single year (e.g. `--year 2025`) |
| `--years <YYYY,...>` | — | Extract multiple comma-separated years (e.g. `--years 2024,2025`) |
| `--all-years` | `false` | Discover and extract all available years on your account |
| `--months <N>` | — | Extract orders from the last `N` months |
| `--from <YYYY-MM-DD>` | — | Start date filter (inclusive) |
| `--to <YYYY-MM-DD>` | — | End date filter (inclusive) |
| `--limit <N>` | — | Stop after `N` matching orders |
| `--no-digital` | `false` | Skip separate digital-order history endpoints |
| `--out <dir>` | `./output` | Output directory for reports, CSV/JSON exports, and invoices |
| `--invoice-format <fmt>` | `pdf` | Invoice file format: `pdf`, `html`, or `both` |
| `--no-invoices` | `false` | Skip downloading local invoice files (still exports invoice URLs) |
| `--spreadsheet-formulas` | `false` | Use Excel/Google Sheets `=SUBTOTAL()` formulas in CSV totals rows |
| `--force` | `false` | Re-download invoices even if already saved locally |
| `--site <domain>` | `www.amazon.com` | Amazon regional domain (e.g. `www.amazon.co.uk`, `www.amazon.ca`, `www.amazon.de`) |
| `--profile <dir>` | `./.chrome-profile` | Persistent Chrome profile directory |
| `--executable-path <path>` | Local Chrome | Custom Chrome, Chromium, Brave, or Edge executable path |
| `--delay <ms>` | `400` | Delay between order requests in milliseconds |
| `-h`, `--help` | — | Show CLI help message |

## Output Files

Running an extraction generates the following inside `--out` (default `./output`, gitignored):

- `report.html` — Interactive offline HTML dashboard with live filtering, sorting, KPI totals, and links to local/remote invoices.
- `orders.csv` — Order-level table (`order_id`, `date`, `recipient`, `item_count`, `items_summary`, `total`, `shipping`, `shipping_refund`, `tax`, `gift_card`, `subscribe_and_save`, `refund`, `payments`, `order_url`, `invoice_url`, `printable_invoice_url`, `local_invoice_file`).
- `items.csv` — Line-item table (`order_id`, `order_date`, `recipient`, `quantity`, `description`, `asin`, `unit_price`, `total_price`, `order_total`, `delivered`, `shipment_status`, `item_url`, `order_url`, `invoice_url`, `local_invoice_file`).
- `orders.json` — Full structured dataset (`metadata`, `summary`, `orders`).

An order's `total` is its full cost, including any part paid by gift card, so an order paid entirely by gift card is not counted as $0.00. Amazon's own "Grand Total" is the amount left to pay after gift cards; it is kept in `orders.json` as `amountCharged`, and the gift card part is in the `gift_card` column.
- `invoices/<orderId>.pdf` (and/or `.html`) — Saved invoice documents per order.

## Tests

Run the unit test suite (no browser or Amazon account required):

```bash
npm test
```

## Privacy & Data Safety

- All extracted order data (`output/`), browser session state (`.chrome-profile/`), logs, and `.env` files are excluded via `.gitignore`.
- No data is transmitted to any third-party service—all scraping, parsing, and report generation happen strictly locally.
- The tool only loads and fetches URLs on the `--site` domain (for example `amazon.com` and its subdomains). Links to any other site are skipped, and a request that redirects off the site is discarded. This has unit tests but has not yet been tried in a live run against Amazon.

## Attribution

Amazon order URL templates and DOM/XPath extraction strategies were adapted from Philip Mulcahy's open-source [Azad](https://github.com/philipmulcahy/azad) Chrome extension (Apache-2.0).

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Not affiliated with or endorsed by Amazon.
