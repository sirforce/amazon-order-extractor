import moment from 'moment';
import { JSDOM, VirtualConsole } from 'jsdom';

export const CURRENCY_STRINGS = [
  '$', '£', '€', 'AUD', 'CAD', 'EUR', 'GBP', 'USD',
];

export const GRAND_TOTAL_LABEL = 'Grand Total';
export const GIFT_CARD_LABEL = 'Gift Card';
export const GIFT_CERTIFICATE_LABEL = 'Gift Certificate';
export const BUONO_REGALO_LABEL = 'Buono Regalo';

export const CARD_NAME_REGEX = /([A-Za-z][A-Za-z0-9. ]{2,49})/;
export const CARD_MASKED_DIGITS_REGEX = /([•*]{3,4})/;
export const CARD_LAST_DIGITS_REGEX = /([0-9]{3,4})/;
export const GIFT_CARD_REGEX = /(Amazon Gift Card|Amazon-Geschenkgutschein)/;

export function currencyRegex() {
  return /(?:\u20ac|€|£|\$|AUD|CAD|EUR|GBP|USD)/;
}

export function positiveCurrencyAmountRegex() {
  return new RegExp(`${currencyRegex().source}\\s*\\d[\\d,.]*`);
}

export function moneyRegEx() {
  return new RegExp(
    `\\s*(-?(${currencyRegex().source})?\\s?(\\d[\\d,]*[.,]\\d\\d))\\s*`
  );
}

export function cleanMixedDecimalSeparators(numberString) {
  if (numberString.includes(',') && numberString.includes('.')) {
    const lastComma = numberString.lastIndexOf(',');
    const lastDot = numberString.lastIndexOf('.');
    if (lastDot > lastComma) {
      // e.g., 1,234.56 -> remove thousand commas
      return numberString.replace(/,/g, '');
    } else {
      // e.g., 1.234,56 -> remove thousand dots, convert decimal comma to dot
      return numberString.replace(/\./g, '').replace(',', '.');
    }
  }
  return numberString;
}

export function parseCurrencyNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value !== 'string') {
    return 0;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'N/A' || trimmed === '-' || trimmed === 'pending') {
    return 0;
  }
  const match = trimmed.match(/-?\s*(?:(?:\u20ac|€|£|\$|AUD|CAD|EUR|GBP|USD)\s*)?(\d[\d,.]*)/);
  if (!match) {
    return 0;
  }
  const isNeg = trimmed.startsWith('-') || trimmed.includes('-$') || trimmed.includes('- $');
  let numStr = cleanMixedDecimalSeparators(match[1]);
  // If single comma with 2 digits at end, treat as decimal separator
  if (numStr.includes(',') && !numStr.includes('.')) {
    if (/,\d{2}$/.test(numStr)) {
      numStr = numStr.replace(',', '.');
    } else {
      numStr = numStr.replace(/,/g, '');
    }
  }
  const parsed = parseFloat(numStr);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return isNeg ? -Math.abs(parsed) : parsed;
}

export function formatMoney(amount, currencySymbol = '$') {
  const num = Number.isFinite(amount) ? amount : 0;
  const sign = num < 0 ? '-' : '';
  return `${sign}${currencySymbol}${Math.abs(num).toFixed(2)}`;
}

export function detectCurrencySymbol(site = 'www.amazon.com') {
  if (site.endsWith('.co.uk')) return '£';
  if (site.endsWith('.de') || site.endsWith('.fr') || site.endsWith('.es') || site.endsWith('.it') || site.endsWith('.nl') || site.endsWith('.com.be') || site.endsWith('.ie')) return '€';
  if (site.endsWith('.co.jp')) return '¥';
  if (site.endsWith('.in')) return '₹';
  return '$';
}

const LOCALES = ['en', 'en-gb', 'de', 'es', 'fr', 'it'];

const ALT_FORMATS = [
  { format: 'MMMM D, YYYY', locale: 'en' },
  { format: 'MMMM DD, YYYY', locale: 'en' },
  { format: 'MMM D, YYYY', locale: 'en' },
  { format: 'MMM DD, YYYY', locale: 'en' },
  { format: 'YYYY-MM-DD', locale: 'en' },
  { format: 'DD MMM YYYY', locale: 'en' },
  { format: 'D MMM YYYY', locale: 'en' },
  { format: 'DD MMM YYYY', locale: 'en-gb' },
  { format: 'DD MMMM YYYY', locale: 'en' },
  { format: 'D MMMM YYYY', locale: 'en' },
  { format: 'D MMM. YYYY', locale: 'en' },
  { format: 'DD MMM. YYYY', locale: 'en' },
  { format: 'DD MMM YYYY', locale: 'fr' },
  { format: 'D MMM YYYY', locale: 'fr' },
  { format: 'DD. MMM YYYY', locale: 'fr' },
  { format: 'D. MMM YYYY', locale: 'fr' },
  { format: 'DD MMMM YYYY', locale: 'de' },
  { format: 'D MMMM YYYY', locale: 'de' },
  { format: 'DD. MMMM YYYY', locale: 'de' },
  { format: 'D. MMMM YYYY', locale: 'de' },
  { format: 'DD MMMM YYYY', locale: 'it' },
  { format: 'D MMMM YYYY', locale: 'it' },
  { format: 'DD. MMMM YYYY', locale: 'it' },
  { format: 'D. MMMM YYYY', locale: 'it' },
];

export function normalizeDateString(ds) {
  if (!ds || typeof ds !== 'string') {
    return '';
  }
  const cleaned = ds.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return '';
  }
  for (const locale of LOCALES) {
    const m = moment(cleaned, 'LL', locale, true);
    if (m.isValid()) {
      return m.format('YYYY-MM-DD');
    }
  }
  for (const rule of ALT_FORMATS) {
    const m = moment(cleaned, rule.format, rule.locale, true);
    if (m.isValid()) {
      return m.format('YYYY-MM-DD');
    }
  }
  // Fallback loose Date parsing for English dates like "March 5, 2025"
  const fallback = new Date(cleaned);
  if (!Number.isNaN(fallback.getTime()) && fallback.getFullYear() >= 2000) {
    const y = fallback.getFullYear();
    const m = String(fallback.getMonth() + 1).padStart(2, '0');
    const d = String(fallback.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return '';
}

export function parseIsoDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return null;
  }
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

const silentVirtualConsole = new VirtualConsole();

export function parseHtmlToDocument(html, url = 'https://www.amazon.com/') {
  // Strip <style> blocks (Amazon uses nested CSS that triggers noisy JSDOM CSSOM errors)
  const cleanedHtml = typeof html === 'string'
    ? html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    : '';
  const dom = new JSDOM(cleanedHtml, { url, virtualConsole: silentVirtualConsole });
  return dom.window.document;
}

// XPath numeric constants (identical in browsers and JSDOM)
const XPATH_ORDERED_NODE_SNAPSHOT_TYPE = 7;
const XPATH_FIRST_ORDERED_NODE_TYPE = 9;

export function findSingleNode(xpathExpr, contextNode) {
  try {
    const doc = contextNode.ownerDocument || contextNode;
    const res = doc.evaluate(
      xpathExpr,
      contextNode,
      null,
      XPATH_FIRST_ORDERED_NODE_TYPE,
      null
    );
    return res.singleNodeValue || null;
  } catch {
    return null;
  }
}

export function findMultipleNodes(xpathExpr, contextNode) {
  try {
    const doc = contextNode.ownerDocument || contextNode;
    const snapshot = doc.evaluate(
      xpathExpr,
      contextNode,
      null,
      XPATH_ORDERED_NODE_SNAPSHOT_TYPE,
      null
    );
    const nodes = [];
    for (let i = 0; i < snapshot.snapshotLength; i++) {
      const node = snapshot.snapshotItem(i);
      if (node) nodes.push(node);
    }
    return nodes;
  } catch {
    return [];
  }
}

export function getFirstText(xpaths, contextNode, defaultValue = '') {
  for (const xp of xpaths) {
    const node = findSingleNode(xp, contextNode);
    if (node && node.textContent != null) {
      const text = node.textContent.trim();
      if (text !== '') {
        return text;
      }
    }
  }
  return defaultValue;
}

export function byRegex(xpaths, regex, defaultValue, contextNode) {
  for (const xp of xpaths) {
    const node = findSingleNode(xp, contextNode);
    if (node && node.textContent != null) {
      const text = node.textContent.trim();
      if (regex) {
        const match = text.match(regex);
        if (match && match[1] != null) {
          return match[1].trim();
        }
      } else if (text !== '') {
        return text;
      }
    }
  }
  return defaultValue;
}

export function byRegexAll(xpaths, regex, defaultValue, contextNode) {
  for (const xp of xpaths) {
    const nodes = findMultipleNodes(xp, contextNode);
    for (const node of nodes) {
      const text = node.textContent?.trim() ?? '';
      const match = text.match(regex);
      if (match && match[1] != null) {
        return match[1].trim();
      }
    }
  }
  return defaultValue;
}

export function firstValid(strategies, defaultValue) {
  for (const fn of strategies) {
    try {
      const val = fn();
      if (isValidResult(val)) {
        return val;
      }
    } catch {
      // try next strategy
    }
  }
  return defaultValue;
}

function isValidResult(val) {
  if (val === null || val === undefined || val === '') return false;
  if (typeof val === 'number' && Number.isNaN(val)) return false;
  if (val instanceof Date && Number.isNaN(val.getTime())) return false;
  if (Array.isArray(val) && val.length === 0) return false;
  return true;
}

/**
 * True when `url` is an http(s) URL on the --site domain: the site's host itself, its domain without
 * a leading "www.", or any subdomain of that (www.amazon.com -> amazon.com, www.amazon.com, smile.amazon.com).
 * Lookalikes such as amazon.com.example.net or notamazon.com are rejected.
 */
export function isOnSiteUrl(url, site = 'www.amazon.com') {
  if (!url || !site) return false;
  let host;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return false;
  }
  const siteHost = String(site).trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/:]/)[0].replace(/\.$/, '');
  if (!siteHost) return false;
  const base = siteHost.replace(/^www\./, '');
  return host === siteHost || host === base || host.endsWith(`.${base}`);
}

export function normalizeUrl(rawUrl, site = 'www.amazon.com') {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  if (trimmed.startsWith(site)) {
    return `https://${trimmed}`;
  }
  const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `https://${site}${path}`;
}

export function getDefaultOrderDetailUrl(orderId, site = 'www.amazon.com') {
  return normalizeUrl(`/your-orders/order-details?orderID=${encodeURIComponent(orderId)}`, site);
}

export function getOrderPaymentUrl(orderId, site = 'www.amazon.com') {
  if (!orderId) return '';
  const suffix = orderId.startsWith('D')
    ? `/gp/digital/your-account/order-summary.html?ie=UTF8&orderID=${encodeURIComponent(orderId)}&print=1&`
    : `/gp/css/summary/print.html/ref=oh_aui_ajax_pi?ie=UTF8&orderID=${encodeURIComponent(orderId)}`;
  return normalizeUrl(suffix, site);
}

export function orderDetailUrlFromListElement(elem, orderId, site = 'www.amazon.com') {
  const patterns = ['order-detail', 'order-summary'];
  const links = Array.from(elem.querySelectorAll('a[href]'))
    .map(a => a.getAttribute('href'))
    .filter(Boolean)
    .filter(href => patterns.some(p => href.includes(p)));

  if (links.length > 0) {
    return normalizeUrl(links[0], site);
  }
  return getDefaultOrderDetailUrl(orderId, site);
}

export function extractAsinFromUrl(url) {
  if (!url) return '';
  const patterns = [
    /\/gp\/product\/([A-Za-z0-9]{10})/,
    /\/dp\/([A-Za-z0-9]{10})/,
    /\/gp\/product\/([A-Za-z0-9]+)/,
    /\/dp\/([A-Za-z0-9]+)/,
  ];
  for (const p of patterns) {
    const m = p.exec(url);
    if (m && m[1]) return m[1];
  }
  return '';
}

export function getOrderListUrlsForYear(site, year, startIndex, includeDigital = true) {
  const langSuffix = site === 'www.amazon.com' || site === 'www.amazon.ca' || site === 'www.amazon.com.mx'
    ? '&language=en_US'
    : (['www.amazon.de', 'www.amazon.es', 'www.amazon.fr', 'www.amazon.in', 'www.amazon.it'].includes(site) ? '&language=en_GB' : '');

  const base = `https://${site}/your-orders/orders?timeFilter=year-${year}&startIndex=${startIndex}${langSuffix}`;
  const urls = [{ kind: 'standard', url: base }];

  if (includeDigital && site === 'www.amazon.com') {
    urls.push({
      kind: 'digital-legacy',
      url: `https://${site}/gp/legacy/order-history?opt=ab&orderFilter=year-${year}&startIndex=${startIndex}&unifiedOrders=0&digitalOrders=1&_encoding=UTF8&returnTo=${langSuffix}`,
    });
    urls.push({
      kind: 'digital-modern',
      url: `https://${site}/your-orders/orders?timeFilter=year-${year}&startIndex=${startIndex}&orderFilter=digital${langSuffix}`,
    });
  }
  return urls;
}

export function getBaseOrdersPageUrl(site = 'www.amazon.com') {
  return `https://${site}/gp/css/order-history?ie=UTF8&ref_=nav_youraccount_orders`;
}

export function sanitizeFilename(name) {
  return String(name).replace(/[^A-Za-z0-9._-]/g, '_');
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
