import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAuthOrChallenge,
  parseAvailableYears,
  parseOrderDetailsPage,
  parseOrderListPage,
  parsePaymentsFromInvoiceHtml,
} from '../src/parsers.js';
import {
  normalizeDateString,
  parseCurrencyNumber,
  extractAsinFromUrl,
  getOrderPaymentUrl,
} from '../src/utils.js';

test('parseCurrencyNumber handles US, EU, negative, and mixed formats', () => {
  assert.equal(parseCurrencyNumber('$123.45'), 123.45);
  assert.equal(parseCurrencyNumber('$1,234.56'), 1234.56);
  assert.equal(parseCurrencyNumber('USD $42.00'), 42);
  assert.equal(parseCurrencyNumber('-$10.50'), -10.5);
  assert.equal(parseCurrencyNumber('€1.234,56'), 1234.56);
  assert.equal(parseCurrencyNumber('N/A'), 0);
  assert.equal(parseCurrencyNumber(''), 0);
});

test('normalizeDateString parses Amazon date formats to ISO YYYY-MM-DD', () => {
  assert.equal(normalizeDateString('March 14, 2025'), '2025-03-14');
  assert.equal(normalizeDateString('January 5, 2024'), '2024-01-05');
  assert.equal(normalizeDateString('2025-07-04'), '2025-07-04');
  assert.equal(normalizeDateString('14 Mar 2025'), '2025-03-14');
});

test('extractAsinFromUrl extracts ASIN from /dp/ and /gp/product/ URLs', () => {
  assert.equal(extractAsinFromUrl('https://www.amazon.com/dp/B08N5WRWNW/ref=ppx'), 'B08N5WRWNW');
  assert.equal(extractAsinFromUrl('/gp/product/B09V3KXJPB?ie=UTF8'), 'B09V3KXJPB');
});

test('getOrderPaymentUrl builds printable invoice URL for physical and digital orders', () => {
  assert.equal(
    getOrderPaymentUrl('111-1234567-1234567', 'www.amazon.com'),
    'https://www.amazon.com/gp/css/summary/print.html/ref=oh_aui_ajax_pi?ie=UTF8&orderID=111-1234567-1234567'
  );
  assert.equal(
    getOrderPaymentUrl('D01-9999999-8888888', 'www.amazon.com'),
    'https://www.amazon.com/gp/digital/your-account/order-summary.html?ie=UTF8&orderID=D01-9999999-8888888&print=1&'
  );
});

test('parseAvailableYears discovers years from Amazon dropdown HTML', () => {
  const html = `
    <html><body>
      <select name="timeFilter" id="timeFilterDropdown">
        <option value="last30">past 30 days</option>
        <option value="months-3">past 3 months</option>
        <option value="year-2026">2026</option>
        <option value="year-2025">2025</option>
        <option value="year-2024">2024</option>
      </select>
    </body></html>
  `;
  assert.deepEqual(parseAvailableYears(html), [2024, 2025, 2026]);
});

test('parseOrderListPage extracts headers across modern Amazon order cards', () => {
  const html = `
    <html><body>
      <div class="your-orders-content-container">
        <div class="order-card js-order-card">
          <div class="order-header">
            <div>
              <span>Order placed</span>
              <div><span class="a-size-base">February 18, 2025</span></div>
            </div>
            <div>
              <span>Total</span>
              <div><span class="value">$64.18</span></div>
            </div>
            <div class="recipient"><span class="trigger-text">Jane Doe</span></div>
            <div class="yohtmlc-order-id"><span dir="ltr">112-3456789-0123456</span></div>
            <a href="/your-orders/order-details?orderID=112-3456789-0123456">View order details</a>
            <a href="/gp/css/summary/print.html?orderID=112-3456789-0123456">Invoice</a>
          </div>
        </div>
      </div>
    </body></html>
  `;

  const result = parseOrderListPage(
    html,
    'https://www.amazon.com/your-orders/orders?timeFilter=year-2025&startIndex=0',
    'www.amazon.com'
  );
  assert.equal(result.foundContainer, true);
  assert.equal(result.headers.length, 1);
  assert.equal(result.headers[0].id, '112-3456789-0123456');
  assert.equal(result.headers[0].date, '2025-02-18');
  assert.equal(result.headers[0].total, '$64.18');
  assert.equal(result.headers[0].who, 'Jane Doe');
  assert.equal(
    result.headers[0].detailUrl,
    'https://www.amazon.com/your-orders/order-details?orderID=112-3456789-0123456'
  );
});

test('parseOrderDetailsPage extracts totals, tax, shipping, items, and invoice links (2024+ layout)', () => {
  const detailHtml = `
    <html><body>
      <span class="order-date-invoice-item">Ordered on February 18, 2025</span>
      <div data-component="shippingAddress"><ul><li>Jane Doe</li><li>123 Main St</li></ul></div>
      <div id="od-subtotals">
        <div>
          <div><span>Item(s) Subtotal:</span></div>
          <div><span>$55.00</span></div>
        </div>
        <div>
          <div><span>Shipping &amp; Handling:</span></div>
          <div><span>$4.99</span></div>
        </div>
        <div>
          <div><span>Estimated tax to be collected:</span></div>
          <div><span>$4.19</span></div>
        </div>
        <div>
          <div><span><strong>Grand Total:</strong></span></div>
          <div><span><strong>$64.18</strong></span></div>
        </div>
      </div>
      <a href="/gp/css/summary/print.html/ref=od_aui_print_invoice?ie=UTF8&orderID=112-3456789-0123456">View printable invoice</a>
      <div class="a-box shipment shipment-is-delivered">
        <div class="shipment-info-container">
          <div class="a-row"><span>Delivered Feb 20, 2025</span></div>
        </div>
        <a href="/progress-tracker/package?orderId=112-3456789-0123456&shipmentId=ABC123">Track package</a>
        <div>
          <div>
            <div class="od-item-view-qty"><span>2</span></div>
            <div>
              <div data-component="itemTitle">
                <a href="/dp/B08N5WRWNW">USB-C Charging Cable 6ft</a>
              </div>
              <div data-component="unitPrice">
                <span>$15.00</span>
              </div>
            </div>
          </div>
          <div>
            <div>
              <div data-component="itemTitle">
                <a href="/gp/product/B09V3KXJPB">Wireless Mouse</a>
              </div>
              <div data-component="unitPrice">
                <span>$25.00</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div data-component="viewPaymentPlanSummaryWidget">
        <div class="pmts-payments-instrument-detail-box">Visa ending in 4242</div>
      </div>
    </body></html>
  `;

  const header = {
    id: '112-3456789-0123456',
    date: '2025-02-18',
    site: 'www.amazon.com',
    detailUrl: 'https://www.amazon.com/your-orders/order-details?orderID=112-3456789-0123456',
    printableInvoiceUrl: 'https://www.amazon.com/gp/css/summary/print.html/ref=oh_aui_ajax_pi?ie=UTF8&orderID=112-3456789-0123456',
    total: '$64.18',
    who: '',
  };

  const order = parseOrderDetailsPage(detailHtml, header, 'www.amazon.com');
  assert.equal(order.orderId, '112-3456789-0123456');
  assert.equal(order.date, '2025-02-18');
  assert.equal(order.who, 'Jane Doe');
  assert.equal(order.totalNumeric, 64.18);
  assert.equal(order.shippingNumeric, 4.99);
  assert.equal(order.taxNumeric, 4.19);
  assert.equal(order.items.length, 2);

  assert.equal(order.items[0].description, 'USB-C Charging Cable 6ft');
  assert.equal(order.items[0].asin, 'B08N5WRWNW');
  assert.equal(order.items[0].quantity, 2);
  assert.equal(order.items[0].unitPriceNumeric, 15);
  assert.equal(order.items[0].totalPriceNumeric, 30);
  assert.equal(order.items[0].url, 'https://www.amazon.com/dp/B08N5WRWNW');
  assert.equal(order.items[0].delivered, 'YES');

  assert.equal(order.items[1].description, 'Wireless Mouse');
  assert.equal(order.items[1].asin, 'B09V3KXJPB');
  assert.equal(order.items[1].quantity, 1);
  assert.equal(order.items[1].unitPriceNumeric, 25);
  assert.equal(order.items[1].totalPriceNumeric, 25);

  assert.match(order.invoiceUrl, /summary\/print\.html/);
  assert.equal(order.payments.length, 1);
  assert.match(order.payments[0], /Visa ending in 4242/);
});

test('parsePaymentsFromInvoiceHtml extracts card details from printable invoice', () => {
  const invoiceHtml = `
    <html><body>
      <div>
        <div>Grand Total: $64.18 Payment Method: Visa | Last digits: 4242 Billing address Jane Doe</div>
      </div>
    </body></html>
  `;
  const payments = parsePaymentsFromInvoiceHtml(invoiceHtml, '2025-02-18', '$64.18');
  assert.deepEqual(payments, ['Visa ending in 4242: $64.18']);
});

test('detectAuthOrChallenge identifies signin and captcha pages', () => {
  assert.equal(detectAuthOrChallenge('https://www.amazon.com/ap/signin?openid=1', '<html></html>'), 'signin');
  assert.equal(detectAuthOrChallenge('https://www.amazon.com/errors/validateCaptcha', '<html>Enter the characters you see below</html>'), 'challenge');
  assert.equal(detectAuthOrChallenge('https://www.amazon.com/your-orders/orders', '<div class="order-card"></div>'), null);
});

test('parseOrderListPage handles nested CSS without error and 2026 header-list-item layout', () => {
  const html = `
    <html><head>
      <style>
        #navbar-main #navbar #nav-xshop { overflow: hidden; #nav-holiday { color: #fff; &:hover { color: #fff; } } }
      </style>
    </head><body>
      <div class="your-orders-content-container">
        <div class="order-card js-order-card">
          <div class="order-header">
            <ul>
              <li class="order-header__header-list-item">
                <span class="a-text-caps">Order placed</span>
                <span>November 22, 2026</span>
              </li>
              <li class="order-header__header-list-item">
                <span class="a-text-caps">Total</span>
                <span>$89.50</span>
              </li>
            </ul>
            <div class="yohtmlc-order-id"><span dir="ltr">114-7654321-1234567</span></div>
            <a href="/your-orders/order-details?orderID=114-7654321-1234567">View order details</a>
          </div>
        </div>
      </div>
    </body></html>
  `;

  const result = parseOrderListPage(
    html,
    'https://www.amazon.com/your-orders/orders?timeFilter=year-2026&startIndex=0',
    'www.amazon.com'
  );
  assert.equal(result.headers.length, 1);
  assert.equal(result.headers[0].id, '114-7654321-1234567');
  assert.equal(result.headers[0].date, '2026-11-22');
  assert.equal(result.headers[0].total, '$89.50');
});

function giftCardDetailHtml({ subtotal, tax, gift, grandTotal }) {
  const giftRow = gift
    ? `<div>
          <div><span>Gift Card Amount:</span></div>
          <div><span>-${gift}</span></div>
        </div>`
    : '';
  return `
    <html><body>
      <span class="order-date-invoice-item">Ordered on October 19, 2026</span>
      <div id="od-subtotals">
        <div>
          <div><span>Item(s) Subtotal:</span></div>
          <div><span>${subtotal}</span></div>
        </div>
        <div>
          <div><span>Shipping &amp; Handling:</span></div>
          <div><span>$0.00</span></div>
        </div>
        <div>
          <div><span>Estimated tax to be collected:</span></div>
          <div><span>${tax}</span></div>
        </div>
        ${giftRow}
        <div>
          <div><span><strong>Grand Total:</strong></span></div>
          <div><span><strong>${grandTotal}</strong></span></div>
        </div>
      </div>
    </body></html>
  `;
}

const giftHeader = {
  id: '112-0000000-0000001',
  date: '2026-10-19',
  site: 'www.amazon.com',
  detailUrl: 'https://www.amazon.com/your-orders/order-details?orderID=112-0000000-0000001',
  total: '$0.00',
  who: '',
};

test('parseOrderDetailsPage counts an order paid entirely by gift card at its full cost, not $0.00', () => {
  const html = giftCardDetailHtml({ subtotal: '$96.97', tax: '$5.82', gift: '$102.79', grandTotal: '$0.00' });
  const order = parseOrderDetailsPage(html, giftHeader, 'www.amazon.com');
  assert.equal(order.giftNumeric, 102.79);
  assert.equal(order.amountChargedNumeric, 0);
  assert.equal(order.totalNumeric, 102.79);
  assert.equal(order.total, '$102.79');
});

test('parseOrderDetailsPage adds a partial gift card payment to the amount charged', () => {
  const html = giftCardDetailHtml({ subtotal: '$33.99', tax: '$2.04', gift: '$16.54', grandTotal: '$19.49' });
  const order = parseOrderDetailsPage(html, { ...giftHeader, total: '$19.49' }, 'www.amazon.com');
  assert.equal(order.amountChargedNumeric, 19.49);
  assert.equal(order.totalNumeric, 36.03);
});

test('parseOrderDetailsPage leaves a genuinely free order at $0.00', () => {
  const html = giftCardDetailHtml({ subtotal: '$0.00', tax: '$0.00', gift: '', grandTotal: '$0.00' });
  const order = parseOrderDetailsPage(html, giftHeader, 'www.amazon.com');
  assert.equal(order.giftNumeric, 0);
  assert.equal(order.totalNumeric, 0);
  assert.equal(order.amountChargedNumeric, 0);
});
