import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium } from 'playwright-core';
import {
  detectAuthOrChallenge,
  extractItemsFromElement,
  parseAvailableYears,
  parseOrderDetailsPage,
  parseOrderListPage,
  parsePaymentsFromInvoiceHtml,
} from './parsers.js';
import {
  getBaseOrdersPageUrl,
  getOrderListUrlsForYear,
  isOnSiteUrl,
  parseHtmlToDocument,
  sanitizeFilename,
  sleep,
} from './utils.js';

async function promptUserToContinue(message) {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('');
    console.log('============================================================');
    console.log(message);
    console.log('============================================================');
    await rl.question('Press ENTER once ready to continue... ');
    console.log('');
  } finally {
    rl.close();
  }
}

/**
 * Refuses any URL that is not on the --site domain, so the tool never requests another site.
 */
function assertOnSite(url, site) {
  if (!isOnSiteUrl(url, site)) {
    throw new Error(`Refusing to load a URL outside ${site}: ${url}`);
  }
}

async function ensureLoggedIn(page, site) {
  const baseUrl = getBaseOrdersPageUrl(site);
  assertOnSite(baseUrl, site);
  console.log(`Opening ${baseUrl} ...`);
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await sleep(1500);

  for (let attempt = 0; attempt < 5; attempt++) {
    const currentUrl = page.url();
    const html = await page.content();
    const blocker = detectAuthOrChallenge(currentUrl, html);

    if (!blocker) {
      const hasOrdersUi =
        html.includes('timeFilter') ||
        html.includes('orderFilter') ||
        html.includes('yohtmlc-order-id') ||
        html.includes('your-orders-content-container') ||
        html.includes('ordersContainer');

      if (hasOrdersUi) {
        console.log('Logged into Amazon successfully.');
        return html;
      }
    }

    const reason =
      blocker === 'challenge'
        ? 'Amazon displayed a verification / CAPTCHA check in the browser window.'
        : 'You are not signed in to Amazon yet (or Amazon requested re-authentication).';

    await promptUserToContinue(
      `${reason}\nPlease complete sign-in / verification in the Chrome window, navigate to Your Orders if needed, and return here.`
    );

    if (!page.url().includes('order-history') && !page.url().includes('your-orders')) {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await sleep(1500);
    }
  }

  return await page.content();
}

/**
 * Fetches an authenticated Amazon URL via the browser's in-page fetch() so cookies,
 * headers, and session state match Chrome identically.
 */
async function authenticatedFetch(page, url, site) {
  assertOnSite(url, site);
  const result = await page.evaluate(async targetUrl => {
    const res = await fetch(targetUrl, {
      credentials: 'include',
      redirect: 'follow',
    });
    const contentType = res.headers.get('content-type') || '';
    const finalUrl = res.url;
    const status = res.status;

    if (contentType.toLowerCase().includes('application/pdf')) {
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      return {
        ok: res.ok,
        status,
        finalUrl,
        contentType,
        isPdf: true,
        base64: btoa(binary),
        text: '',
      };
    }

    const text = await res.text();
    return {
      ok: res.ok,
      status,
      finalUrl,
      contentType,
      isPdf: false,
      base64: '',
      text,
    };
  }, url);
  // A redirect may have ended off the site: discard what came back rather than use it.
  assertOnSite(result.finalUrl, site);
  return result;
}

/**
 * Loads a URL in a Playwright page, pausing for the user if Amazon shows a sign-in or verification screen.
 */
async function gotoWithAuthGuard(page, url, site, waitForSelector = null) {
  assertOnSite(url, site);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });

  if (waitForSelector) {
    try {
      await page.waitForSelector(waitForSelector, { timeout: 6_000 });
    } catch {
      // May legitimately be an empty page or a different layout
    }
  } else {
    await sleep(600);
  }

  let currentUrl = page.url();
  let html = await page.content();
  let blocker = detectAuthOrChallenge(currentUrl, html);

  while (blocker) {
    await promptUserToContinue(
      blocker === 'challenge'
        ? `Amazon showed a verification prompt while loading:\n${url}\nPlease complete it in the Chrome window.`
        : `Amazon requested sign-in while loading:\n${url}\nPlease sign in inside the Chrome window.`
    );
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (waitForSelector) {
      try {
        await page.waitForSelector(waitForSelector, { timeout: 6_000 });
      } catch {
        // ignore
      }
    } else {
      await sleep(600);
    }
    currentUrl = page.url();
    html = await page.content();
    blocker = detectAuthOrChallenge(currentUrl, html);
  }

  // Sign-in pages may live on another Amazon host, so check only the final page we read from.
  assertOnSite(currentUrl, site);
  return { url: currentUrl, html };
}

/**
 * Fetches HTML for a detail/items page via fast in-page fetch, falling back to interactive page navigation
 * if Amazon redirects to sign-in or challenge.
 */
async function fetchHtmlWithFallback(apiPage, interactivePage, url, site) {
  assertOnSite(url, site);
  try {
    const res = await authenticatedFetch(apiPage, url, site);
    if (res.ok && !res.isPdf) {
      const blocker = detectAuthOrChallenge(res.finalUrl, res.text);
      if (!blocker && res.text && res.text.length > 500) {
        return { url: res.finalUrl, html: res.text };
      }
    }
  } catch {
    // Fall back to direct page navigation
  }

  return await gotoWithAuthGuard(interactivePage, url, site);
}

/**
 * Downloads an order's invoice as PDF (via direct PDF URL or CDP Page.printToPDF on Amazon's
 * printable invoice page) and/or HTML.
 */
async function downloadInvoice({
  apiPage,
  invoicePage,
  cdpSession,
  order,
  invoicesDir,
  invoiceFormat = 'pdf',
  force = false,
  site,
}) {
  const safeId = sanitizeFilename(order.orderId);
  const pdfPath = path.join(invoicesDir, `${safeId}.pdf`);
  const htmlPath = path.join(invoicesDir, `${safeId}.html`);
  const relPdf = path.join('invoices', `${safeId}.pdf`);
  const relHtml = path.join('invoices', `${safeId}.html`);

  const wantPdf = invoiceFormat === 'pdf' || invoiceFormat === 'both';
  const wantHtml = invoiceFormat === 'html' || invoiceFormat === 'both';

  // Resume support: skip if already downloaded
  if (!force) {
    if (wantPdf && !wantHtml) {
      try {
        await fs.access(pdfPath);
        return { localInvoiceFile: relPdf, localInvoiceHtmlFile: '', invoiceHtml: '', cached: true };
      } catch {
        // not cached yet
      }
    } else if (wantHtml && !wantPdf) {
      try {
        await fs.access(htmlPath);
        return { localInvoiceFile: relHtml, localInvoiceHtmlFile: relHtml, invoiceHtml: '', cached: true };
      } catch {
        // not cached yet
      }
    }
  }

  let savedPdf = '';
  let savedHtml = '';
  let invoiceHtml = '';

  // 1) If Amazon gave a direct /invoice link that serves an actual PDF, download it directly.
  if (wantPdf && order.directInvoiceUrl && !order.directInvoiceUrl.includes('summary/print')) {
    try {
      const res = await authenticatedFetch(apiPage, order.directInvoiceUrl, site);
      if (res.ok && res.isPdf && res.base64) {
        await fs.writeFile(pdfPath, Buffer.from(res.base64, 'base64'));
        savedPdf = relPdf;
      }
    } catch {
      // Fall through to printable invoice page
    }
  }

  // 2) Navigate to Amazon's printable invoice summary page to capture HTML and/or print to PDF.
  const targetInvoiceUrl = order.printableInvoiceUrl || order.invoiceUrl;
  if (targetInvoiceUrl && ((wantPdf && !savedPdf) || wantHtml) && !isOnSiteUrl(targetInvoiceUrl, site)) {
    console.warn(`  [warn] Skipping invoice for ${order.orderId}: its link is outside ${site} (${targetInvoiceUrl}).`);
  } else if (targetInvoiceUrl && ((wantPdf && !savedPdf) || wantHtml)) {
    const loaded = await gotoWithAuthGuard(invoicePage, targetInvoiceUrl, site);
    invoiceHtml = loaded.html;

    if (wantHtml) {
      await fs.writeFile(htmlPath, invoiceHtml, 'utf8');
      savedHtml = relHtml;
    }

    if (wantPdf && !savedPdf) {
      try {
        // Wait briefly for images/styles on printable invoice
        await sleep(350);
        const { data } = await cdpSession.send('Page.printToPDF', {
          printBackground: true,
          preferCSSPageSize: true,
          marginTop: 0.4,
          marginBottom: 0.4,
          marginLeft: 0.4,
          marginRight: 0.4,
        });
        await fs.writeFile(pdfPath, Buffer.from(data, 'base64'));
        savedPdf = relPdf;
      } catch (err) {
        console.warn(`  [warn] PDF print failed for ${order.orderId} (${err.message}); falling back to HTML.`);
        if (!savedHtml && invoiceHtml) {
          await fs.writeFile(htmlPath, invoiceHtml, 'utf8');
          savedHtml = relHtml;
        }
      }
    }
  }

  return {
    localInvoiceFile: savedPdf || savedHtml || '',
    localInvoiceHtmlFile: savedHtml || '',
    invoiceHtml,
    cached: false,
  };
}

/**
 * Main extraction orchestrator.
 */
export async function runExtraction(options) {
  const {
    site = 'www.amazon.com',
    years: requestedYears = [],
    allYears = false,
    months = null,
    fromDate = null,
    toDate = null,
    limit = null,
    includeDigital = true,
    downloadInvoices = true,
    invoiceFormat = 'pdf',
    force = false,
    delayMs = 400,
    outDir,
    profileDir,
    executablePath = null,
    channel = 'chrome',
  } = options;

  await fs.mkdir(outDir, { recursive: true });
  await fs.mkdir(profileDir, { recursive: true });
  const invoicesDir = path.join(outDir, 'invoices');
  if (downloadInvoices) {
    await fs.mkdir(invoicesDir, { recursive: true });
  }

  const launchOpts = {
    headless: false,
    viewport: { width: 1280, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  };
  if (executablePath) {
    launchOpts.executablePath = executablePath;
  } else if (channel) {
    launchOpts.channel = channel;
  }

  console.log(`Launching Chrome with persistent profile: ${profileDir}`);
  const context = await chromium.launchPersistentContext(profileDir, launchOpts);

  try {
    const pages = context.pages();
    const mainPage = pages.length > 0 ? pages[0] : await context.newPage();
    const baseHtml = await ensureLoggedIn(mainPage, site);

    const discoveredYears = parseAvailableYears(baseHtml, site);
    const currentYear = new Date().getFullYear();

    // Determine target date range & years
    let effectiveFrom = fromDate;
    let effectiveTo = toDate;

    if (months && months > 0) {
      const now = new Date();
      const start = new Date(now);
      start.setMonth(start.getMonth() - months);
      effectiveFrom = start.toISOString().slice(0, 10);
      effectiveTo = now.toISOString().slice(0, 10);
    }

    let targetYears = [];
    if (requestedYears.length > 0) {
      targetYears = [...new Set(requestedYears)].sort((a, b) => b - a);
    } else if (effectiveFrom || effectiveTo) {
      const startY = effectiveFrom ? Number(effectiveFrom.slice(0, 4)) : (discoveredYears[0] || currentYear);
      const endY = effectiveTo ? Number(effectiveTo.slice(0, 4)) : currentYear;
      for (let y = endY; y >= startY; y--) {
        targetYears.push(y);
      }
    } else if (allYears) {
      targetYears = discoveredYears.length > 0
        ? [...new Set([...discoveredYears, currentYear])].sort((a, b) => b - a)
        : [currentYear];
    } else {
      targetYears = [currentYear];
    }

    console.log(
      `Available years detected: ${discoveredYears.length ? discoveredYears.join(', ') : '(none detected, using requested)'}`
    );
    console.log(`Scraping year(s): ${targetYears.join(', ')}${effectiveFrom ? ` (from ${effectiveFrom}${effectiveTo ? ` to ${effectiveTo}` : ''})` : ''}`);

    // Phase 1: Collect order headers across paginated list pages
    const allHeadersMap = new Map();
    const targetYearSet = new Set(targetYears);

    const isHeaderInScope = h => {
      if (!h.date) return true;
      const y = Number(h.date.slice(0, 4));
      if (!targetYearSet.has(y)) return false;
      if (effectiveFrom && h.date < effectiveFrom) return false;
      if (effectiveTo && h.date > effectiveTo) return false;
      return true;
    };

    for (const year of targetYears) {
      const templates = getOrderListUrlsForYear(site, year, 0, includeDigital);

      for (const tpl of templates) {
        let startIndex = 0;
        let consecutiveEmpty = 0;
        console.log(`\nFetching ${year} [${tpl.kind}] order list...`);

        while (true) {
          const urlList = getOrderListUrlsForYear(site, year, startIndex, includeDigital);
          const targetUrl = urlList.find(u => u.kind === tpl.kind)?.url;
          if (!targetUrl) break;

          const selector = '.yohtmlc-order-id, .order-card, .js-order-card, .order';
          let { url: finalUrl, html } = await gotoWithAuthGuard(mainPage, targetUrl, site, selector);
          let parsed = parseOrderListPage(html, finalUrl, site);

          // Retry once on empty page (ported from fetchAllPages in order_list_page.ts)
          if (parsed.headers.length === 0) {
            await sleep(1500);
            ({ url: finalUrl, html } = await gotoWithAuthGuard(mainPage, targetUrl, site, selector));
            parsed = parseOrderListPage(html, finalUrl, site);
          }

          if (parsed.headers.length === 0) {
            consecutiveEmpty++;
            if (consecutiveEmpty >= 1) {
              break;
            }
          } else {
            consecutiveEmpty = 0;
            let addedOnPage = 0;
            for (const h of parsed.headers) {
              if (isHeaderInScope(h) && !allHeadersMap.has(h.id)) {
                allHeadersMap.set(h.id, h);
                addedOnPage++;
              }
            }

            const dated = parsed.headers.map(h => h.date).filter(Boolean);
            const sortedDates = [...dated].sort();
            const dateRangeLabel = sortedDates.length
              ? ` [${sortedDates[sortedDates.length - 1]}..${sortedDates[0]}]`
              : '';
            console.log(
              `  startIndex=${startIndex}: found ${parsed.headers.length} orders${dateRangeLabel} (${addedOnPage} in range, total matching: ${allHeadersMap.size})`
            );

            // Stop paginating early once orders are older than the requested --from / --months cutoff
            if (effectiveFrom && dated.length > 0) {
              const allOlder = dated.every(d => d < effectiveFrom);
              const tailOlder = dated.length >= 2 && dated.slice(-2).every(d => d < effectiveFrom);
              if (allOlder || tailOlder) {
                console.log(`  Reached orders older than ${effectiveFrom}; stopping pagination for ${year} [${tpl.kind}].`);
                break;
              }
            }

            if (limit && allHeadersMap.size >= limit) {
              break;
            }
            if (parsed.headers.length < 10) {
              // Last page for this template
              break;
            }
          }

          startIndex += 10;
          await sleep(delayMs);
        }

        if (limit && allHeadersMap.size >= limit) {
          break;
        }
      }
    }

    // Filter headers by requested year(s) & optional date range
    let headers = Array.from(allHeadersMap.values()).filter(isHeaderInScope);

    // Sort newest first
    headers.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    if (limit && headers.length > limit) {
      headers = headers.slice(0, limit);
    }

    console.log(`\nFound ${headers.length} matching order(s). Extracting order details, items, and invoices...`);

    // Second page dedicated to invoice rendering/PDF printing & interactive fallbacks
    const invoicePage = await context.newPage();
    const cdpSession = await context.newCDPSession(invoicePage);

    const extractedOrders = [];

    for (let idx = 0; idx < headers.length; idx++) {
      const header = headers[idx];
      const prefix = `[${idx + 1}/${headers.length}]`;

      try {
        // Fetch order details HTML
        const detailResult = await fetchHtmlWithFallback(mainPage, invoicePage, header.detailUrl, site);
        const order = parseOrderDetailsPage(detailResult.html, header, site);

        // Fetch separate /item-details page if items weren't inline (grocery / multi-item orders)
        if (order.items.length === 0 && order.itemsUrl) {
          try {
            const itemsRes = await fetchHtmlWithFallback(mainPage, invoicePage, order.itemsUrl, site);
            const itemsDoc = parseHtmlToDocument(itemsRes.html, order.itemsUrl);
            order.items = extractItemsFromElement(itemsDoc.documentElement, header, site);
          } catch (err) {
            console.warn(`  ${prefix} [warn] failed to fetch items_url for ${header.id}: ${err.message}`);
          }
        }

        // Download invoice file (PDF / HTML)
        let localInvoiceFile = '';
        let localInvoiceHtmlFile = '';
        let invoiceHtmlForPayments = '';

        if (downloadInvoices) {
          const invRes = await downloadInvoice({
            apiPage: mainPage,
            invoicePage,
            cdpSession,
            order,
            invoicesDir,
            invoiceFormat,
            force,
            site,
          });
          localInvoiceFile = invRes.localInvoiceFile;
          localInvoiceHtmlFile = invRes.localInvoiceHtmlFile;
          invoiceHtmlForPayments = invRes.invoiceHtml;
        } else if (order.payments.length === 0 && order.printableInvoiceUrl) {
          // Still fetch printable invoice HTML cheaply for payment info if missing
          try {
            const invRes = await authenticatedFetch(mainPage, order.printableInvoiceUrl, site);
            if (invRes.ok && !invRes.isPdf) {
              invoiceHtmlForPayments = invRes.text;
            }
          } catch {
            // optional
          }
        }

        if (order.payments.length === 0 && invoiceHtmlForPayments) {
          order.payments = parsePaymentsFromInvoiceHtml(
            invoiceHtmlForPayments,
            order.date,
            order.total,
            site
          );
        }

        order.localInvoiceFile = localInvoiceFile;
        order.localInvoiceHtmlFile = localInvoiceHtmlFile;
        extractedOrders.push(order);

        console.log(
          `${prefix} ${order.orderId} | ${order.date || '????-??-??'} | ${order.total || '$0.00'} | ${order.items.length} item(s)${localInvoiceFile ? ` | ${localInvoiceFile}` : ''}`
        );
      } catch (err) {
        console.error(`${prefix} [error] failed to extract order ${header.id}: ${err.message}`);
        extractedOrders.push({
          orderId: header.id,
          date: header.date || '',
          site,
          who: header.who || '',
          total: header.total || '',
          totalNumeric: 0,
          shipping: '',
          shippingNumeric: 0,
          shippingRefund: '',
          shippingRefundNumeric: 0,
          tax: '',
          taxNumeric: 0,
          usTax: '',
          vat: '',
          gst: '',
          pst: '',
          gift: '',
          giftNumeric: 0,
          subscribeAndSave: '',
          subscribeAndSaveNumeric: 0,
          refund: '',
          refundNumeric: 0,
          orderUrl: header.detailUrl,
          invoiceUrl: header.cardInvoiceUrl || header.printableInvoiceUrl,
          directInvoiceUrl: header.cardInvoiceUrl || '',
          printableInvoiceUrl: header.printableInvoiceUrl,
          itemsUrl: '',
          payments: [],
          shipments: [],
          items: [],
          localInvoiceFile: '',
          localInvoiceHtmlFile: '',
          error: err.message,
        });
      }

      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }

    return {
      metadata: {
        extractedAt: new Date().toISOString(),
        site,
        years: targetYears,
        fromDate: effectiveFrom || null,
        toDate: effectiveTo || null,
        totalOrders: extractedOrders.length,
      },
      orders: extractedOrders,
    };
  } finally {
    await context.close();
  }
}
