import {
  BUONO_REGALO_LABEL,
  CARD_LAST_DIGITS_REGEX,
  CARD_MASKED_DIGITS_REGEX,
  CURRENCY_STRINGS,
  GIFT_CARD_LABEL,
  GIFT_CARD_REGEX,
  GIFT_CERTIFICATE_LABEL,
  GRAND_TOTAL_LABEL,
  byRegex,
  byRegexAll,
  extractAsinFromUrl,
  findMultipleNodes,
  findSingleNode,
  firstValid,
  formatMoney,
  getFirstText,
  getOrderPaymentUrl,
  moneyRegEx,
  normalizeDateString,
  normalizeUrl,
  orderDetailUrlFromListElement,
  parseCurrencyNumber,
  parseHtmlToDocument,
  positiveCurrencyAmountRegex,
  detectCurrencySymbol,
} from './utils.js';

export const ORDER_CARD_XPATH =
  './/*[' +
  'contains(concat(" ", normalize-space(@class), " "), " js-order-card ") ' +
  'or contains(concat(" ", normalize-space(@class), " "), " order-card ") ' +
  'or contains(concat(" ", normalize-space(@class), " "), " order ") ' +
  'or @id="orderCard"' +
  ']';

export const ORDER_LIST_CONTAINER_XPATH =
  '//div[contains(@class, "your-orders-content-container") ' +
  'or @id="ordersContainer" ' +
  'or @id="yourOrderInfoSection"]';

/**
 * Detects if a loaded page/response redirected to sign-in or an Amazon anti-bot/CAPTCHA challenge.
 */
export function detectAuthOrChallenge(url = '', html = '') {
  const lowerUrl = (url || '').toLowerCase();
  const lowerHtml = (html || '').toLowerCase();

  if (
    lowerUrl.includes('/ap/signin') ||
    lowerUrl.includes('/ap/mfa') ||
    lowerUrl.includes('/ap/cvf') ||
    lowerHtml.includes('id="ap_email"') ||
    lowerHtml.includes('id="ap_password"') ||
    lowerHtml.includes('name="signin"')
  ) {
    return 'signin';
  }

  if (
    lowerUrl.includes('/errors/validatecaptcha') ||
    lowerHtml.includes('enter the characters you see below') ||
    lowerHtml.includes('type the characters you see in this image') ||
    lowerHtml.includes('opfcaptcha') ||
    lowerHtml.includes('captcha') && lowerHtml.includes('amazon') && !lowerHtml.includes('order-card') && !lowerHtml.includes('yohtmlc-order-id')
  ) {
    return 'challenge';
  }

  return null;
}

/**
 * Discovers available order history years from Amazon's order-history page.
 * Ported from src/js/periods.ts.
 */
export function parseAvailableYears(html, site = 'www.amazon.com') {
  const doc = parseHtmlToDocument(html, `https://${site}/`);

  function extractFromOptions(xpathExpr, readCandidate) {
    const nodes = findMultipleNodes(xpathExpr, doc.documentElement);
    return nodes
      .filter(el => el && el.textContent)
      .map(readCandidate)
      .filter(s => s !== null && /^\d{4}$/.test(s))
      .map(Number)
      .filter(year => year >= 2004)
      .sort((a, b) => a - b);
  }

  const strategy0 = () =>
    extractFromOptions(
      '//select[@name="orderFilter" or @name="timeFilter"]/option[@value]',
      el => {
        const val = el.getAttribute('value')?.trim() ?? '';
        const valMatch = val.match(/^year-(\d{4})$/);
        if (valMatch) return valMatch[1];
        return el.textContent
          .replace('en', '')
          .replace('nel', '')
          .trim();
      }
    );

  const strategy1 = () =>
    extractFromOptions(
      '//select[@id="timeFilterDropdown"]/option',
      el => {
        const val = el.getAttribute('value')?.trim() ?? '';
        const valMatch = val.match(/^year-(\d{4})$/);
        if (valMatch) return valMatch[1];
        if (/^\d{4}$/.test(val)) return val;
        return el.textContent?.trim() ?? null;
      }
    );

  const years = firstValid([strategy0, strategy1], []);
  return [...new Set(years)].sort((a, b) => a - b);
}

/**
 * Extracts an order ID from an order card element using the extension's 3 strategies.
 * Ported from src/js/order_header.ts.
 */
export function extractOrderId(elem) {
  const strategy0 = () => {
    const anchors = Array.from(elem.getElementsByTagName('a'));
    for (const a of anchors) {
      const href = a.getAttribute('href');
      if (!href) continue;
      const match = href.match(/.*(?:orderID=|orderNumber%3D|orderId=)([A-Za-z0-9-]+)/);
      if (match && match[1]) {
        return match[1];
      }
    }
    return null;
  };

  const strategy1 = () => {
    const node = findSingleNode(
      './/a[contains(@class, "a-button-text") and contains(@href, "orderID=")]/text()[normalize-space(.)="Order details"]/parent::*',
      elem
    );
    const href = node?.getAttribute?.('href');
    if (href) {
      const match = href.match(/.*orderID=([^?&]+)/);
      if (match && match[1]) return match[1];
    }
    return null;
  };

  const strategy2 = () => {
    const node = findSingleNode(
      './/div[contains(@class, "yohtmlc-order-id")]//span[@dir="ltr"]',
      elem
    );
    return node?.textContent?.trim() || null;
  };

  return firstValid([strategy0, strategy1, strategy2], '');
}

/**
 * Extracts a single order header from an order card DOM element.
 * Ported from src/js/order_header.ts.
 */
export function extractOrderHeader(elem, listUrl, site = 'www.amazon.com') {
  const id = extractOrderId(elem);
  if (!id) return null;

  const labels = [
    'Commande effectuée',
    'Order placed',
    'Ordine effettuato',
    'Pedido realizado',
    'Subscription charged on',
  ].map(s => s.toLowerCase());

  const dateIso = firstValid(
    [
      () => {
        const xpaths = labels.flatMap(label => [
          `.//span[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'${label}')]/../../div/span[contains(@class,"value") or contains(@class,"a-size-base")]`,
          `.//span[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'${label}')]/../div/span[contains(@class,"value") or contains(@class,"a-size-base")]`,
        ]);
        return normalizeDateString(getFirstText(xpaths, elem, ''));
      },
      () => {
        const xpaths = labels.map(
          label =>
            `.//div[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'), "${label}")]/following-sibling::div`
        );
        return normalizeDateString(getFirstText(xpaths, elem, ''));
      },
      () => {
        // 2026+ Amazon header list layout: scan all spans/divs inside the matching header item for a parseable date
        for (const label of labels) {
          const nodes = findMultipleNodes(
            `.//li[contains(@class,"order-header__header-list-item") and contains(translate(.,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),"${label.split(' ')[0]}")]//*[self::span or self::div]`,
            elem
          );
          for (const node of nodes) {
            const parsed = normalizeDateString(node.textContent || '');
            if (parsed) return parsed;
          }
        }
        return '';
      },
      () => {
        // Resilient fallback: match a date pattern inside the order header block
        const headerEl =
          findSingleNode('.//*[contains(@class,"order-header")]', elem) || elem;
        const text = (headerEl.textContent || '').replace(/\s+/g, ' ');
        const dateMatch = text.match(
          /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2},\s+20\d{2}\b|\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+20\d{2}\b|\b20\d{2}-\d{2}-\d{2}\b/i
        );
        return dateMatch ? normalizeDateString(dateMatch[0]) : '';
      },
    ],
    ''
  );

  let resolvedSite = site;
  if (listUrl) {
    const m = listUrl.match(/.*\/\/([^/]+)/);
    if (m && m[1]) resolvedSite = m[1];
  }

  const detailUrl = orderDetailUrlFromListElement(elem, id, resolvedSite);
  const printableInvoiceUrl = getOrderPaymentUrl(id, resolvedSite);

  const total = firstValid(
    [
      () =>
        getFirstText(
          [
            './/div[contains(span,"Total")]/div/span[contains(@class,"value")]',
            './/div[contains(span,"Total")]/../div/span[contains(@class,"value")]',
            './/div[contains(span,"Total")]/div[last()]/span',
            './/div[contains(span,"Total")]/../div[last()]/span',
          ],
          elem,
          ''
        ),
      () => {
        const nodes = findMultipleNodes(
          './/li[contains(@class,"order-header__header-list-item") and contains(translate(.,"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz"),"total")]//span',
          elem
        );
        for (const node of nodes) {
          const text = (node.textContent || '').trim();
          if (positiveCurrencyAmountRegex().test(text)) {
            return text;
          }
        }
        return '';
      },
    ],
    ''
  );

  const who = getFirstText(
    [
      './/div[contains(@class,"recipient")]//span[@class="trigger-text"]',
      './/div[contains(@id,"shipToInsertionNode")]//a',
    ],
    elem,
    ''
  ).trim();

  // Check if an invoice link is already visible on the order card
  const cardInvoiceNode = findSingleNode(
    './/a[contains(@href, "/invoice") or contains(@href, "_invoice") or contains(@href, "summary/print")]',
    elem
  );
  const cardInvoiceHref = cardInvoiceNode?.getAttribute?.('href');
  const cardInvoiceUrl = cardInvoiceHref ? normalizeUrl(cardInvoiceHref, resolvedSite) : '';

  return {
    id,
    date: dateIso,
    site: resolvedSite,
    listUrl,
    detailUrl,
    printableInvoiceUrl,
    cardInvoiceUrl,
    total: total.trim(),
    who,
  };
}

/**
 * Parses an order list page HTML and returns deduplicated order headers.
 * Ported from src/js/order_list_page.ts.
 */
export function parseOrderListPage(html, listUrl, site = 'www.amazon.com') {
  const doc = parseHtmlToDocument(html, listUrl || `https://${site}/`);
  const container = findSingleNode(ORDER_LIST_CONTAINER_XPATH, doc.documentElement);
  if (!container) {
    return { foundContainer: false, headers: [] };
  }

  const cards = findMultipleNodes(ORDER_CARD_XPATH, container);
  const headers = [];
  const seen = new Set();

  for (const card of cards) {
    const header = extractOrderHeader(card, listUrl, site);
    if (header && header.id && !seen.has(header.id)) {
      seen.add(header.id);
      headers.push(header);
    }
  }

  return { foundContainer: true, headers };
}

/**
 * Price splitting helper from src/js/item.ts, enhanced so both unitPrice and totalPrice
 * are computed when possible.
 */
function buildItemPrices(reportedPrice, quantity, isTotalPrice, site) {
  const sym = detectCurrencySymbol(site);
  const num = parseCurrencyNumber(reportedPrice);
  const qty = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;

  if (!reportedPrice || num === 0) {
    return {
      unitPrice: reportedPrice || '',
      unitPriceNumeric: num,
      totalPrice: reportedPrice || '',
      totalPriceNumeric: num,
    };
  }

  if (qty === 1) {
    return {
      unitPrice: reportedPrice,
      unitPriceNumeric: num,
      totalPrice: reportedPrice,
      totalPriceNumeric: num,
    };
  }

  if (isTotalPrice) {
    const unitNum = Math.round((num / qty) * 100) / 100;
    return {
      unitPrice: formatMoney(unitNum, sym),
      unitPriceNumeric: unitNum,
      totalPrice: reportedPrice,
      totalPriceNumeric: num,
    };
  } else {
    const totalNum = Math.round(num * qty * 100) / 100;
    return {
      unitPrice: reportedPrice,
      unitPriceNumeric: num,
      totalPrice: formatMoney(totalNum, sym),
      totalPriceNumeric: totalNum,
    };
  }
}

/**
 * Extracts items from a DOM container (shipment box, order details page, or /item-details page).
 * Ported directly from all 6 strategies in src/js/item.ts.
 */
export function extractItemsFromElement(orderElem, orderHeader, site = 'www.amazon.com') {
  const makeItem = (description, rawUrl, qty, rawPrice, isTotalPrice = false) => {
    const url = rawUrl ? normalizeUrl(rawUrl, site) : '';
    const asin = extractAsinFromUrl(url);
    const prices = buildItemPrices(rawPrice, qty, isTotalPrice, site);
    return {
      description: (description || '').replace(/\s+/g, ' ').trim(),
      quantity: qty,
      ...prices,
      url,
      asin,
    };
  };

  // Strategy 0: classic physical order fixed-left-grid-inner
  function strategy0() {
    const itemXpath =
      './/div[contains(@class, "fixed-left-grid-inner") and .//a[contains(@href, "/gp/product/")] and .//*[contains(@class, "price")]]';
    const itemElems = findMultipleNodes(itemXpath, orderElem);
    const items = [];
    for (const itemElem of itemElems) {
      const link = findSingleNode(
        './/a[@class="a-link-normal" and contains(@href, "/gp/product/") and not(img)]',
        itemElem
      );
      if (!link) continue;
      const description = (link.textContent || '').trim();
      const href = (link.getAttribute('href') || '').trim();
      const qtyNode = findSingleNode('.//span[@class="item-view-qty"]', itemElem);
      const qty = parseInt((qtyNode?.textContent || '1').trim(), 10) || 1;
      const priceNode = findSingleNode('.//*[contains(@class, "price")]', itemElem);
      const price = (priceNode?.textContent || '').trim();
      if (description) {
        items.push(makeItem(description, href, qty, price, false));
      }
    }
    return items;
  }

  // Strategy 1: Digital orders
  function strategy1() {
    const itemElems = findMultipleNodes(
      '//*[contains(text(), "Ordered") or contains(text(), "Commandé")]/parent::*/parent::*/parent::*',
      orderElem
    );
    const items = [];
    for (const itemElem of itemElems) {
      const link = findSingleNode('.//a[contains(@href, "/dp/")]', itemElem);
      if (!link) continue;
      const description = (link.textContent || '').trim();
      const href = (link.getAttribute('href') || '').trim();
      const qtyMatch = link.parentNode?.parentNode?.textContent?.match(/Qty:\s*(\d+)/);
      const qty = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;
      const priceMatch = link.parentNode?.parentNode?.nextSibling?.nextSibling?.textContent?.match(moneyRegEx());
      const price = priceMatch ? priceMatch[1].trim() : '';
      if (description) {
        items.push(makeItem(description, href, qty, price, false));
      }
    }
    return items;
  }

  // Strategy 2: Legacy Amazon.com /product/
  function strategy2() {
    const itemElems = findMultipleNodes(
      '//div[contains(@id, "orderDetails")]//a[contains(@href, "/product/")]/parent::*',
      orderElem
    );
    const items = [];
    for (const itemElem of itemElems) {
      const link = findSingleNode('.//a[contains(@href, "/product/")]', itemElem);
      if (!link) continue;
      const description = (link.textContent || '').trim();
      const href = (link.getAttribute('href') || '').trim();
      const qtyMatch = link.parentNode?.parentNode?.textContent?.match(/Qty:\s*(\d+)/);
      const qty = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;
      const priceMatch = link.parentNode?.parentNode?.nextSibling?.nextSibling?.textContent?.match(moneyRegEx());
      const price = priceMatch ? priceMatch[1].trim() : '';
      if (description) {
        items.push(makeItem(description, href, qty, price, false));
      }
    }
    return items;
  }

  // Strategy 3: Grocery / Amazon Fresh / Whole Foods
  function strategy3() {
    const itemElems = findMultipleNodes(
      '//div[contains(@class, "a-section")]//span[contains(@id, "item-total-price")]/parent::div/parent::div/parent::div',
      orderElem
    );
    const items = [];
    for (const itemElem of itemElems) {
      const link = findSingleNode(
        './/a[contains(@class, "a-link-normal") and contains(@href, "/product/")]',
        itemElem
      );
      if (!link) continue;
      const description = (link.textContent || '').trim();
      const href = (link.getAttribute('href') || '').trim();
      const sqty = link.parentNode?.nextElementSibling?.textContent?.trim() ?? '1';
      const qty = parseInt(sqty, 10);
      if (Number.isNaN(qty)) continue;
      const priceNode = findSingleNode('.//span[contains(@id, "item-total-price")]', itemElem);
      const price = (priceNode?.textContent || '').trim();
      if (description) {
        items.push(makeItem(description, href, qty, price, true));
      }
    }
    return items;
  }

  // Strategy 4: Modern 2024-2026 physical orders (data-component="itemTitle" / "unitPrice")
  function strategy4() {
    const itemElems = findMultipleNodes(
      './/div/div[contains(@data-component, "itemTitle")]/..',
      orderElem
    );
    const items = [];
    for (const itemElem of itemElems) {
      const link = findSingleNode('.//div[@data-component="itemTitle"]//a', itemElem);
      const titleNode = link || findSingleNode('.//div[@data-component="itemTitle"]', itemElem);
      if (!titleNode) continue;
      const description = (titleNode.textContent || '').trim();
      const href = link ? (link.getAttribute('href') || '').trim() : '';
      const qtyNode =
        findSingleNode('.//div[@class="od-item-view-qty"]/span', itemElem) ||
        findSingleNode('..//div[@class="od-item-view-qty"]/span', itemElem) ||
        findSingleNode('../..[count(.//div[@data-component="itemTitle"])=1]//div[@class="od-item-view-qty"]/span', itemElem) ||
        findSingleNode('.//span[@class="item-view-qty"]', itemElem);
      const qty = parseInt((qtyNode?.textContent || '1').trim(), 10) || 1;
      const priceNode = findSingleNode(
        './/div[@data-component="unitPrice"]//span[not(span) and normalize-space(.)!=""]',
        itemElem
      ) || findSingleNode('.//div[@data-component="unitPrice"]//span[contains(@class,"a-offscreen")]', itemElem)
        || findSingleNode('.//div[@data-component="unitPrice"]', itemElem);
      const priceText = (priceNode?.textContent || '').trim();
      const priceMatch = priceText.match(moneyRegEx());
      const price = priceMatch ? priceMatch[1].trim() : priceText;
      if (description) {
        items.push(makeItem(description, href, qty, price, false));
      }
    }
    return items;
  }

  // Strategy 5: Digital subscription orders (2025+)
  function strategy5() {
    const itemHeaders = findMultipleNodes(
      '//div[@id="digitalOrderSummaryContainer"]//tr//td//b[contains(text(), "Ordered")]/parent::*/parent::*',
      orderElem
    );
    if (itemHeaders.length !== 1) return [];
    const firstItemRow = itemHeaders[0].nextElementSibling;
    if (!firstItemRow) return [];
    const itemCells = findMultipleNodes('.//td', firstItemRow);
    if (itemCells.length < 2) return [];
    const lines = itemCells[0].innerHTML.split(/<br\s*\/?>/i).map(part => {
      const div = orderElem.ownerDocument.createElement('div');
      div.innerHTML = part.trim();
      return (div.textContent || '').trim();
    });
    const description = lines[0] || '';
    const qty = parseInt(lines[2] || '1', 10) || 1;
    const price = (itemCells[1].textContent || '').trim();
    const url = `/gp/digital/your-account/order-summary.html?orderID=${orderHeader.id}`;
    if (!description) return [];
    return [makeItem(description, url, qty, price, false)];
  }

  return firstValid(
    [strategy4, strategy0, strategy3, strategy1, strategy2, strategy5],
    []
  );
}

/**
 * Extracts shipments from an order detail document.
 * Ported from src/js/shipment.ts.
 */
function extractShipments(doc, header, site) {
  const docElem = doc.documentElement;

  const strategyA = () => {
    const candidates = findMultipleNodes('//div[contains(@class, "a-box shipment")]', docElem);
    return candidates.filter(el => {
      const cls = el.getAttribute('class') || '';
      return cls.split(/\s+/).includes('shipment');
    });
  };

  const strategyB = () =>
    findMultipleNodes(
      '//div[div[@data-component="shipmentsLeftGrid"]/div[div[@data-component="shipmentStatus"]]]',
      docElem
    );

  const elems = firstValid([strategyA, strategyB], []);

  return elems.map(shipmentElem => {
    const classAttr = shipmentElem.getAttribute('class') || '';
    const lowerText = (shipmentElem.textContent || '').toLowerCase();
    let delivered = 'UNKNOWN';
    if (classAttr.includes('shipment-is-delivered') || lowerText.includes('delivered')) {
      delivered = 'YES';
    } else if (lowerText.includes('return complete')) {
      delivered = 'RETURNED';
    } else if (lowerText.includes('arriving')) {
      delivered = 'NO';
    }

    const statusNode = findSingleNode(
      ".//div[contains(@class, 'shipment-info-container')]//div[@class='a-row']/span | .//div[@data-component='shipmentStatus']",
      shipmentElem
    );
    const status = (statusNode?.textContent || '').replace(/\s+/g, ' ').trim();

    const trackNode = findSingleNode(
      ".//a[contains(@href, '/progress-tracker/')] | .//a[contains(@href, '/ship-track')]",
      shipmentElem
    );
    const trackingLink = trackNode?.getAttribute?.('href')
      ? normalizeUrl(trackNode.getAttribute('href'), site)
      : '';

    const refund = byRegexAll(
      [".//div[contains(@class, ' shipment')]//span[contains(text(), 'Refund for this return')]/../../../../..//span/text()"],
      moneyRegEx(),
      '',
      shipmentElem
    );

    const items = extractItemsFromElement(shipmentElem, header, site).map(it => ({
      ...it,
      delivered,
      shipmentStatus: status,
      trackingLink,
    }));

    return {
      delivered,
      status,
      trackingLink,
      refund: refund || '',
      items,
    };
  });
}

function extractVisibleText(node, clone = false) {
  const target = clone ? node.cloneNode(true) : node;
  if (target.querySelectorAll) {
    for (const tag of ['script', 'style']) {
      target.querySelectorAll(tag).forEach(el => el.remove());
    }
  }
  return (target.textContent || '').replace(/\s+/g, ' ').trim();
}

/**
 * Extracts payment descriptions from an order detail document.
 * Ported from src/js/payment.ts (paymentsFromDetailPage).
 */
export function extractPaymentsFromDetailDoc(doc, orderDateIso, defaultTotal, giftAmount = '') {
  const docElem = doc.documentElement;
  const formatPayment = (source, amount) => `${source}: ${orderDateIso || '?'}: ${amount}`;

  function strategy0() {
    const nodes = findMultipleNodes('//*[contains(@class, "paystationpaymentmethod")]', docElem);
    if (!nodes.length) return [];
    const cardText = extractVisibleText(nodes[0], true);
    if (!cardText) return [];
    return [formatPayment(cardText, defaultTotal)];
  }

  function strategy2() {
    const trimmedTotal = (defaultTotal || '').trim();
    const ccyAmountPattern = new RegExp(`^${positiveCurrencyAmountRegex().source}$`);
    if (!ccyAmountPattern.test(trimmedTotal)) return [];
    if ((giftAmount || '').trim() !== '') return [];

    const aapiNodes = findMultipleNodes('//*[@data-component="aapiPaymentMethods"]', docElem);
    if (aapiNodes.some(n => (n.textContent || '').trim() !== '')) return [];

    const widgetNodes = findMultipleNodes('//*[@data-component="viewPaymentPlanSummaryWidget"]', docElem);
    if (widgetNodes.length !== 1) return [];

    const widget = widgetNodes[0];
    const rowNodes = findMultipleNodes(
      './/*[@data-testid="payment-instrument-message" or contains(@class, "pmts-payments-instrument-detail-box")]',
      widget
    );
    if (rowNodes.length !== 1) return [];

    const cardText = extractVisibleText(rowNodes[0], true);
    const cardDetailsPattern = new RegExp(
      `(?:${CARD_MASKED_DIGITS_REGEX.source}|ending in)\\s*${CARD_LAST_DIGITS_REGEX.source}`,
      'i'
    );
    const nonCardPattern = new RegExp(
      [GIFT_CARD_REGEX.source, GIFT_CARD_LABEL, GIFT_CERTIFICATE_LABEL, BUONO_REGALO_LABEL, 'reward\\s*points'].join('|'),
      'i'
    );
    if (!cardDetailsPattern.test(cardText) || nonCardPattern.test(cardText)) return [];
    if (positiveCurrencyAmountRegex().test(cardText) || moneyRegEx().test(cardText)) return [];

    return [formatPayment(cardText, trimmedTotal)];
  }

  // Fallback: grab clean instrument text from payment widget if present
  function strategyFallback() {
    const rows = findMultipleNodes(
      '//*[@data-component="viewPaymentPlanSummaryWidget"]//*[contains(@class, "pmts-payments-instrument-detail-box") or @data-testid="payment-instrument-message"]',
      docElem
    );
    const texts = rows.map(r => extractVisibleText(r, true)).filter(Boolean);
    if (texts.length === 1 && defaultTotal) {
      return [formatPayment(texts[0], defaultTotal)];
    }
    return [...new Set(texts)];
  }

  return firstValid([strategy0, strategy2, strategyFallback], []);
}

/**
 * Extracts payment lines from a printable invoice HTML page.
 * Ported from src/js/payment.ts (payments_from_invoice).
 */
export function parsePaymentsFromInvoiceHtml(html, orderDateIso = '', defaultTotal = '', site = 'www.amazon.com') {
  const doc = parseHtmlToDocument(html, `https://${site}/`);
  const docElem = doc.documentElement;
  const formatPayment = (source, amount) => `${source}: ${orderDateIso || '?'}: ${amount}`;

  function strategy1() {
    const labels = ['Credit Card transactions', 'Transactions de carte de crédit'];
    const xp = labels
      .map(label => `//b[contains(text(),"${label}")]/../../..//td[contains(text(),":")]/..`)
      .join('|');
    return findMultipleNodes(xp, docElem)
      .map(row =>
        (row.textContent || '')
          .replace(/[\n\r]/g, ' ')
          .replace(/\s+/g, ' ')
          .replace(/ : /g, ': ')
          .trim()
      )
      .filter(Boolean);
  }

  function strategy2() {
    const blocks = findMultipleNodes('//*[contains(text(), "Payment Method")]/../self::*', docElem)
      .map(e => (e.textContent || '').replace(/\s+/g, ' ').trim());

    const extract = pattern =>
      blocks.map(s => {
        const m = pattern.exec(s);
        return m ? m[1].trim() : '';
      });

    const cardNames = extract(/Payment Method:\s*([A-Za-z0-9 /]*)\s*\|/).filter(Boolean);
    const suffixes = extract(/Last digits:\s*(\d+)/i);
    const amounts = extract(new RegExp(`${GRAND_TOTAL_LABEL}:\\s*(.*?)\\s*Payment Method`, 'i'));

    const count = Math.min(cardNames.length, suffixes.length, amounts.length);
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push(`${cardNames[i]} ending in ${suffixes[i]}: ${amounts[i]}`);
    }
    return out;
  }

  function strategy3() {
    const roots = findMultipleNodes(
      '//*[@data-component="viewPaymentPlanSummaryWidget"]//*[contains(@class, "pmts-payments-instrument-detail-box")]',
      docElem
    );
    const texts = roots.map(r => extractVisibleText(r, true)).filter(Boolean);
    if (texts.length === 1 && orderDateIso && defaultTotal) {
      return [formatPayment(texts[0], defaultTotal)];
    }
    return texts;
  }

  return firstValid([strategy1, strategy2, strategy3], []);
}

/**
 * Parses an Amazon order details HTML page into structured details, shipments, and items.
 * Ported from src/js/order_details.ts.
 */
export function parseOrderDetailsPage(html, header, site = 'www.amazon.com') {
  const doc = parseHtmlToDocument(html, header.detailUrl || `https://${site}/`);
  const docElem = doc.documentElement;

  const who = header.who || getFirstText(
    [
      './/*[contains(@class,"displayAddressFullName")]',
      './/div[@data-component="shippingAddress"]/ul/li[1]',
      './/table[contains(@class,"sample")]/tbody/tr/td/div/text()[2]',
      './/div[contains(@class,"recipient")]//span[@class="trigger-text"]',
      './/div[contains(text(),"Recipient")]',
      './/li[contains(@class,"displayAddressFullName")]/text()',
    ],
    docElem,
    ''
  ).trim();

  const detailDateRaw = byRegex(
    [
      '//*[contains(@class,"order-date-invoice-item")]/text()',
      '//*[contains(@class, "orderSummary")]//*[contains(text(), "Digital Order: ")]/text()',
    ],
    /(?:Ordered on|Commandé le|Digital Order:)\s*(.*)/i,
    null,
    docElem
  );
  const dateIso = normalizeDateString(detailDateRaw) || header.date || '';

  // Grand Total extraction (all 8 extension XPaths)
  const titles = [
    'Grand total',
    GRAND_TOTAL_LABEL,
    'Total general',
    'Total for this order',
    'Total of this order',
    'Total de este pedido',
    'Total del pedido',
    'Montant total TTC',
    'Total général du paiement',
  ];
  const currencyOr = CURRENCY_STRINGS.map(ccy => `contains(text(), "${ccy}")`).join(' or ');

  let rawTotal = byRegex(
    [
      '//span[@class="a-color-price a-text-bold"]/text()',
      '//b[contains(text(),"Total for this Order")]/text()',
      '//span[contains(@id,"grand-total-amount")]/text()',
      `//div[contains(@id,"od-subtotals")]//*[.//text()[contains(.,"${GRAND_TOTAL_LABEL}")] or .//text()[contains(.,"Montant total TTC")] or .//text()[contains(.,"Total général du paiement")]]/parent::div/following-sibling::div/span`,
      `//span[contains(text(),"${GRAND_TOTAL_LABEL}:")]/parent::*/parent::*/parent::*/div/span[${currencyOr}]/parent::*/parent::*`,
      `//span[contains(text(),"${GRAND_TOTAL_LABEL}:")]/parent::*/parent::*/div/span[${currencyOr}]/parent::*/parent::*`,
      `//span[contains(text(),"${GRAND_TOTAL_LABEL}:")]/parent::dt/parent::div/following-sibling::div/dd/span`,
      `//*[${titles.map(t => `contains(text(), "${t}")`).join(' or ')}]`,
    ],
    null,
    null,
    docElem
  );

  let total = '';
  // Only a Grand Total read from this page is known to be net of gift cards; the list-page fallback is not.
  const totalFromDetailPage = Boolean(rawTotal);
  if (rawTotal) {
    const cleaned = rawTotal.replace(/^.*:/, '').replace(/[\n\t ]/g, '').replace('-', '');
    const m = cleaned.match(positiveCurrencyAmountRegex());
    total = m ? m[0] : cleaned;
  }
  if (!total && header.total) {
    total = header.total;
  }

  // Gift card amount
  const rawGift = byRegex(
    [
      `//div[contains(@id,"od-subtotals")]//span[.//text()[(contains(.,"Gift") or contains(.,"Importo ${BUONO_REGALO_LABEL}")) and not(contains(., "wrap"))]]/parent::div/following-sibling::div/span`,
      '//span[contains(@id, "giftCardAmount-amount")]/text()',
      `//span[text()[contains(.,"${GIFT_CERTIFICATE_LABEL}")]]`,
      `//span[text()[contains(.,"${GIFT_CARD_LABEL}") and not(contains(.,"${GIFT_CARD_LABEL}s"))] and not (@data-testid)]/ancestor::div[2][not (@data-pmts-component-id)]`,
    ],
    null,
    null,
    docElem
  );
  let gift = '';
  if (rawGift) {
    const m = rawGift.match(/Gift (?:Certificate|Card) Amount:\s*-?([$£€0-9.,]*)/i);
    if (m && m[1]) {
      gift = m[1];
    } else if (/\d/.test(rawGift)) {
      gift = rawGift.replace('-', '').trim();
    }
  }

  // Amazon's "Grand Total" is what was left to pay after gift cards, so an order paid entirely by
  // gift card shows $0.00. Keep that as amountCharged, and make total the full cost of the order.
  const amountCharged = total;
  const giftAmount = Math.abs(parseCurrencyNumber(gift) || 0);
  if (giftAmount > 0 && totalFromDetailPage) {
    const fullTotal = Math.round((parseCurrencyNumber(amountCharged) + giftAmount) * 100) / 100;
    total = formatMoney(fullTotal, detectCurrencySymbol(site));
  }

  // Shipping / postage
  const postage = byRegex(
    [
      ['Postage', 'Shipping', 'Livraison', 'Delivery', 'Costi di spedizione']
        .map(
          label =>
            `//div[contains(@id,"od-subtotals")]//span[.//text()[contains(.,"${label}")]]/parent::div/following-sibling::div/span`
        )
        .join('|'),
    ],
    null,
    '',
    docElem
  ) || '';

  const postageRefund = byRegex(
    [
      '//div[contains(@id,"od-subtotals")]//span[.//text()[contains(.,"FREE Shipping")]]/parent::div/following-sibling::div/span',
    ],
    null,
    '',
    docElem
  ) || '';

  const subscribeAndSave = byRegex(
    ['//span[contains(text(), "Subscribe & Save:")]/../following-sibling::div/span/text()'],
    moneyRegEx(),
    '',
    docElem
  ) || '';

  // US Tax
  let usTax = byRegex(
    [
      '//div[text() = "Tax Collected:"]/following-sibling::div/text()',
      '//span[.//text()[contains(.,"Estimated tax to be collected:")]]/../../div[2]/span/text()',
      '//span[contains(@id, "totalTax-amount")]/text()',
      '//span[contains(text(),"Estimated tax to be collected:")]/parent::dt/parent::div/following-sibling::div/dd/span',
    ],
    moneyRegEx(),
    '',
    docElem
  ) || '';
  if (!usTax) {
    const taxRow = getFirstText(['.//tr[contains(td,"Tax Collected:")]'], docElem, '');
    if (taxRow) {
      usTax = taxRow.match(moneyRegEx())?.[1]?.trim() ?? '';
    }
  }

  // VAT / GST / PST
  const vatWords = ['Estimated VAT', 'Estimated tax', 'Estimated TVA', 'Estimated IVA', 'VAT', 'tax', 'TVA', 'IVA'];
  const vat = firstValid(
    [
      () => {
        const xpaths = vatWords
          .map(
            label =>
              `//div[contains(@id,"od-subtotals")]//span[contains(text(),"${label}") and not(contains(text(),"before") or contains(text(),"Before") or contains(text(),"esclusa"))]/parent::div/following-sibling::div/span`
          )
          .concat([
            '//div[contains(@class,"a-row pmts-summary-preview-single-item-amount")]//span[contains(text(),"VAT")]/parent::div/following-sibling::div/span',
            '//div[@id="digitalOrderSummaryContainer"]//*[text()[contains(.,"VAT: ")]]',
            '//div[contains(@class, "orderSummary")]//*[text()[contains(.,"VAT: ")]]',
          ]);
        const val = byRegex(xpaths, null, null, docElem);
        if (val) {
          const m = val.match(new RegExp('VAT:' + moneyRegEx().source, 'i'));
          if (m && m[1]) return m[1].trim();
        }
        return val || '';
      },
      () =>
        byRegex(
          [
            vatWords
              .map(
                label =>
                  `//div[contains(@id, "od-subtotals")]//span[.//text()[starts-with(., "${label}")]]/parent::div/following-sibling::div/span`
              )
              .join('|'),
          ],
          null,
          '',
          docElem
        ),
    ],
    ''
  );

  const gst = byRegex(
    [
      ['GST', 'HST']
        .map(
          label =>
            `//div[contains(@id,"od-subtotals")]//span[contains(text(),"${label}") and not(contains(.,"Before"))]/ancestor::div[position()=1]/following-sibling::div/span`
        )
        .join('|'),
    ],
    moneyRegEx(),
    '',
    docElem
  ) || '';

  const pst = byRegex(
    [
      ['PST', 'RST', 'QST']
        .map(
          label =>
            `//div[contains(@id,"od-subtotals")]//span[contains(text(),"${label}") and not(contains(.,"Before"))]/ancestor::div[position()=1]/following-sibling::div/span`
        )
        .join('|'),
    ],
    moneyRegEx(),
    '',
    docElem
  ) || '';

  const refund = getFirstText(
    ['Refund', 'Totale rimborso'].map(
      label =>
        `//div[contains(@id,"od-subtotals")]//span[.//text()[contains(.,"${label}")]]/ancestor::div[1]/following-sibling::div/span`
    ),
    docElem,
    ''
  );

  // Invoice URL (direct link from detail page if present, else printable summary URL)
  const invoiceNode = findSingleNode(
    '//a[contains(@href, "/invoice") or contains(@href, "_invoice") or contains(@href, "summary/print")]',
    docElem
  );
  const directInvoiceHref = invoiceNode?.getAttribute?.('href') || '';
  const directInvoiceUrl = directInvoiceHref ? normalizeUrl(directInvoiceHref, site) : (header.cardInvoiceUrl || '');
  const printableInvoiceUrl = header.printableInvoiceUrl || getOrderPaymentUrl(header.id, site);
  const invoiceUrl = directInvoiceUrl || printableInvoiceUrl;

  // Separate /item-details page URL (some grocery / multi-item orders)
  let itemsUrl = '';
  const itemDetailLinks = findMultipleNodes('//a[contains(@href, "/item-details")]', docElem);
  for (const node of itemDetailLinks) {
    const href = node.getAttribute?.('href') || '';
    if (/\/item-details(\?.*)?$/.test(href)) {
      itemsUrl = normalizeUrl(href, site);
      break;
    }
  }

  // Shipments & items
  const shipments = extractShipments(doc, header, site);
  let items = shipments.flatMap(s => s.items);
  if (items.length === 0) {
    items = extractItemsFromElement(docElem, header, site);
  }

  const payments = extractPaymentsFromDetailDoc(doc, dateIso, amountCharged, gift);

  const taxRaw = site.endsWith('.com') ? (usTax || vat) : (vat || usTax);

  return {
    orderId: header.id,
    date: dateIso,
    site,
    who,
    total,
    totalNumeric: parseCurrencyNumber(total),
    amountCharged,
    amountChargedNumeric: parseCurrencyNumber(amountCharged),
    shipping: postage,
    shippingNumeric: parseCurrencyNumber(postage),
    shippingRefund: postageRefund,
    shippingRefundNumeric: parseCurrencyNumber(postageRefund),
    tax: taxRaw,
    taxNumeric: parseCurrencyNumber(taxRaw),
    usTax,
    vat,
    gst,
    pst,
    gift,
    giftNumeric: parseCurrencyNumber(gift),
    subscribeAndSave,
    subscribeAndSaveNumeric: parseCurrencyNumber(subscribeAndSave),
    refund,
    refundNumeric: parseCurrencyNumber(refund),
    orderUrl: header.detailUrl,
    invoiceUrl,
    directInvoiceUrl,
    printableInvoiceUrl,
    itemsUrl,
    payments,
    shipments: shipments.map(({ items: _items, ...rest }) => rest),
    items,
  };
}
