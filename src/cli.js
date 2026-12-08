#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runExtraction } from './scraper.js';
import { exportAll } from './exporters.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');

function printHelp() {
  console.log(`
Amazon Order, Item & Invoice Extractor (CLI)
Built from the URL templates & DOM extraction logic in the Azad Chrome extension.

Usage:
  npm run extract -- [options]
  node src/cli.js [options]

Date / Scope Options:
  --year <YYYY>               Extract a single year (e.g. --year 2025)
  --years <YYYY,YYYY,...>     Extract multiple years (e.g. --years 2024,2025)
  --all-years                 Discover and extract all available years on your account
  --months <N>                Extract orders from the last N months (e.g. --months 3)
  --from <YYYY-MM-DD>         Start date filter (inclusive)
  --to <YYYY-MM-DD>           End date filter (inclusive)
  --limit <N>                 Stop after N matching orders (handy for a quick test run)
  --no-digital                Skip separate digital-order history endpoints

Invoice & Output Options:
  --out <dir>                 Output folder (default: ./output)
  --invoice-format <fmt>      Invoice download format: pdf | html | both (default: pdf)
  --no-invoices               Skip downloading local invoice files (still exports invoice URLs)
  --spreadsheet-formulas      Use Excel/Sheets =SUBTOTAL() formulas in CSV totals row
  --force                     Re-download invoices even if already saved locally

Browser / Connection Options:
  --site <domain>             Amazon domain (default: www.amazon.com)
  --profile <dir>             Persistent Chrome profile dir (default: ./.chrome-profile)
  --executable-path <path>    Custom Chrome/Chromium/Brave executable path
  --delay <ms>                Delay between order requests in ms (default: 400)
  -h, --help                  Show this help message

Examples:
  # Extract current year orders, items, totals, and PDF invoices:
  npm run extract

  # Quick test on your 5 most recent orders:
  npm run extract -- --limit 5

  # Extract all of 2025 with both PDF and HTML invoices:
  npm run extract -- --year 2025 --invoice-format both --out ./output/2025

  # Extract the last 3 months with Excel SUBTOTAL formulas in CSV:
  npm run extract -- --months 3 --spreadsheet-formulas

  # Extract every available year on your account:
  npm run extract -- --all-years --out ./output/all-years
`);
}

function parseYearsOption(yearOpt, yearsOpt) {
  const years = [];
  for (const raw of [yearOpt, yearsOpt].filter(Boolean)) {
    for (const part of String(raw).split(',')) {
      const y = Number(part.trim());
      if (!Number.isInteger(y) || y < 2004 || y > 2100) {
        throw new Error(`Invalid year value: "${part}"`);
      }
      years.push(y);
    }
  }
  return [...new Set(years)];
}

async function main() {
  const { values } = parseArgs({
    options: {
      year: { type: 'string' },
      years: { type: 'string' },
      'all-years': { type: 'boolean', default: false },
      months: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      limit: { type: 'string' },
      site: { type: 'string', default: 'www.amazon.com' },
      out: { type: 'string', default: path.join(PKG_ROOT, 'output') },
      profile: { type: 'string', default: path.join(PKG_ROOT, '.chrome-profile') },
      'invoice-format': { type: 'string', default: 'pdf' },
      'no-invoices': { type: 'boolean', default: false },
      'no-digital': { type: 'boolean', default: false },
      'spreadsheet-formulas': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      delay: { type: 'string', default: '400' },
      'executable-path': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: false,
  });

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  const invoiceFormat = values['invoice-format'].toLowerCase();
  if (!['pdf', 'html', 'both'].includes(invoiceFormat)) {
    throw new Error(`Invalid --invoice-format "${invoiceFormat}". Use pdf, html, or both.`);
  }

  const years = parseYearsOption(values.year, values.years);
  const months = values.months ? Number(values.months) : null;
  if (months !== null && (!Number.isFinite(months) || months <= 0)) {
    throw new Error(`Invalid --months value: "${values.months}"`);
  }

  const limit = values.limit ? Number(values.limit) : null;
  if (limit !== null && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error(`Invalid --limit value: "${values.limit}"`);
  }

  const delayMs = Number(values.delay);
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new Error(`Invalid --delay value: "${values.delay}"`);
  }

  const outDir = path.resolve(values.out);
  const profileDir = path.resolve(values.profile);

  const data = await runExtraction({
    site: values.site,
    years,
    allYears: values['all-years'],
    months,
    fromDate: values.from || null,
    toDate: values.to || null,
    limit,
    includeDigital: !values['no-digital'],
    downloadInvoices: !values['no-invoices'],
    invoiceFormat,
    force: values.force,
    delayMs,
    outDir,
    profileDir,
    executablePath: values['executable-path'] || null,
  });

  const { summary, files } = await exportAll(data, outDir, {
    spreadsheetFormulas: values['spreadsheet-formulas'],
  });

  console.log('\n==================== EXTRACTION COMPLETE ====================');
  console.log(`Orders extracted:    ${summary.orderCount}`);
  console.log(`Items extracted:     ${summary.itemCount} (${summary.totalQuantity} total units)`);
  console.log(`Invoices downloaded: ${summary.invoicesDownloaded}`);
  console.log(`Grand Total:         ${summary.totalSpentFormatted}`);
  console.log(`Tax:                 ${summary.totalTaxFormatted}`);
  console.log(`Shipping:            ${summary.totalShippingFormatted}`);
  console.log(`Refunds:             ${summary.totalRefundFormatted}`);
  console.log('');
  console.log('Generated files:');
  console.log(`  HTML Report: ${files.htmlPath}`);
  console.log(`  Orders CSV:  ${files.ordersCsvPath}`);
  console.log(`  Items CSV:   ${files.itemsCsvPath}`);
  console.log(`  JSON Data:   ${files.jsonPath}`);
  if (!values['no-invoices']) {
    console.log(`  Invoices:    ${path.join(outDir, 'invoices')}`);
  }
  console.log('=============================================================\n');
}

main().catch(err => {
  console.error('\nExtraction failed:', err?.message || err);
  process.exit(1);
});
