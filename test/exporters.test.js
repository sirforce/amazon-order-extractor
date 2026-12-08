import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildHtmlReport,
  buildItemsCsv,
  buildOrdersCsv,
  computeSummary,
  exportAll,
} from '../src/exporters.js';

const SAMPLE_DATA = {
  metadata: {
    extractedAt: '2025-03-01T12:00:00.000Z',
    site: 'www.amazon.com',
    years: [2025],
    fromDate: null,
    toDate: null,
    totalOrders: 2,
  },
  orders: [
    {
      orderId: '112-3456789-0123456',
      date: '2025-02-18',
      site: 'www.amazon.com',
      who: 'Jane Doe',
      total: '$64.18',
      totalNumeric: 64.18,
      shipping: '$4.99',
      shippingNumeric: 4.99,
      shippingRefund: '',
      shippingRefundNumeric: 0,
      tax: '$4.19',
      taxNumeric: 4.19,
      gift: '',
      giftNumeric: 0,
      subscribeAndSave: '',
      subscribeAndSaveNumeric: 0,
      refund: '',
      refundNumeric: 0,
      orderUrl: 'https://www.amazon.com/your-orders/order-details?orderID=112-3456789-0123456',
      invoiceUrl: 'https://www.amazon.com/gp/css/summary/print.html?orderID=112-3456789-0123456',
      printableInvoiceUrl: 'https://www.amazon.com/gp/css/summary/print.html?orderID=112-3456789-0123456',
      localInvoiceFile: 'invoices/112-3456789-0123456.pdf',
      payments: ['Visa ending in 4242: 2025-02-18: $64.18'],
      items: [
        {
          description: 'USB-C Charging Cable, "Braided" 6ft',
          quantity: 2,
          unitPrice: '$15.00',
          unitPriceNumeric: 15,
          totalPrice: '$30.00',
          totalPriceNumeric: 30,
          asin: 'B08N5WRWNW',
          url: 'https://www.amazon.com/dp/B08N5WRWNW',
          delivered: 'YES',
          shipmentStatus: 'Delivered Feb 20',
        },
        {
          description: 'Wireless Mouse',
          quantity: 1,
          unitPrice: '$25.00',
          unitPriceNumeric: 25,
          totalPrice: '$25.00',
          totalPriceNumeric: 25,
          asin: 'B09V3KXJPB',
          url: 'https://www.amazon.com/gp/product/B09V3KXJPB',
          delivered: 'YES',
          shipmentStatus: 'Delivered Feb 20',
        },
      ],
    },
    {
      orderId: 'D01-9999999-8888888',
      date: '2025-01-10',
      site: 'www.amazon.com',
      who: 'Jane Doe',
      total: '$14.99',
      totalNumeric: 14.99,
      shipping: '',
      shippingNumeric: 0,
      shippingRefund: '',
      shippingRefundNumeric: 0,
      tax: '$1.00',
      taxNumeric: 1.0,
      gift: '',
      giftNumeric: 0,
      subscribeAndSave: '',
      subscribeAndSaveNumeric: 0,
      refund: '$5.00',
      refundNumeric: 5.0,
      orderUrl: 'https://www.amazon.com/gp/digital/your-account/order-summary.html?orderID=D01-9999999-8888888',
      invoiceUrl: 'https://www.amazon.com/gp/digital/your-account/order-summary.html?orderID=D01-9999999-8888888&print=1&',
      printableInvoiceUrl: 'https://www.amazon.com/gp/digital/your-account/order-summary.html?orderID=D01-9999999-8888888&print=1&',
      localInvoiceFile: 'invoices/D01-9999999-8888888.pdf',
      payments: ['Visa ending in 4242: 2025-01-10: $14.99'],
      items: [
        {
          description: 'Kindle eBook <Special Edition>',
          quantity: 1,
          unitPrice: '$13.99',
          unitPriceNumeric: 13.99,
          totalPrice: '$13.99',
          totalPriceNumeric: 13.99,
          asin: 'B00EXAMPLE',
          url: 'https://www.amazon.com/dp/B00EXAMPLE',
          delivered: 'YES',
          shipmentStatus: 'Digital',
        },
      ],
    },
  ],
};

test('computeSummary aggregates order, item, and yearly totals accurately', () => {
  const summary = computeSummary(SAMPLE_DATA.orders, 'www.amazon.com');
  assert.equal(summary.orderCount, 2);
  assert.equal(summary.itemCount, 3);
  assert.equal(summary.totalQuantity, 4);
  assert.equal(summary.invoicesDownloaded, 2);
  assert.equal(summary.totalSpent, 79.17);
  assert.equal(summary.totalSpentFormatted, '$79.17');
  assert.equal(summary.totalTax, 5.19);
  assert.equal(summary.totalShipping, 4.99);
  assert.equal(summary.totalRefund, 5.0);
  assert.equal(summary.byYear['2025'].totalSpent, 79.17);
});

test('buildOrdersCsv and buildItemsCsv escape quotes/commas and include totals & links', () => {
  const summary = computeSummary(SAMPLE_DATA.orders, 'www.amazon.com');
  const ordersCsv = buildOrdersCsv(SAMPLE_DATA.orders, summary);
  assert.ok(ordersCsv.startsWith('\ufefforder_id,'));
  assert.ok(ordersCsv.includes('""Braided""'));
  assert.ok(ordersCsv.includes('invoices/112-3456789-0123456.pdf'));
  assert.ok(ordersCsv.includes('TOTAL (2 orders)'));
  assert.ok(ordersCsv.includes('79.17'));

  const formulaCsv = buildOrdersCsv(SAMPLE_DATA.orders, summary, { spreadsheetFormulas: true });
  assert.ok(formulaCsv.includes('=SUBTOTAL(109,F2:F3)'));

  const itemsCsv = buildItemsCsv(SAMPLE_DATA.orders, summary);
  assert.ok(itemsCsv.startsWith('\ufefforder_id,order_date,'));
  assert.ok(itemsCsv.includes('B08N5WRWNW'));
  assert.ok(itemsCsv.includes('68.99')); // 30 + 25 + 13.99
});

test('exportAll writes orders.csv, items.csv, orders.json, and self-contained report.html', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'amz-export-test-'));
  try {
    const { summary, files } = await exportAll(SAMPLE_DATA, tmpDir);
    assert.equal(summary.totalSpent, 79.17);

    const html = await fs.readFile(files.htmlPath, 'utf8');
    assert.ok(html.includes('Amazon</span> Order History'));
    assert.ok(html.includes('112-3456789-0123456'));
    assert.ok(html.includes('invoices/112-3456789-0123456.pdf'));
    // Ensure HTML special chars in embedded JSON are escaped safely
    assert.ok(!html.includes('<Special Edition>'));
    assert.ok(html.includes('\\u003cSpecial Edition\\u003e'));

    const json = JSON.parse(await fs.readFile(files.jsonPath, 'utf8'));
    assert.equal(json.summary.totalSpent, 79.17);
    assert.equal(json.orders.length, 2);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
