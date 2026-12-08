import fs from 'node:fs/promises';
import path from 'node:path';
import { detectCurrencySymbol, formatMoney, parseCurrencyNumber } from './utils.js';

const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

export function computeSummary(orders, site = 'www.amazon.com') {
  const currency = detectCurrencySymbol(site);
  let totalSpent = 0;
  let totalTax = 0;
  let totalShipping = 0;
  let totalShippingRefund = 0;
  let totalGift = 0;
  let totalSubscribeAndSave = 0;
  let totalRefund = 0;
  let itemCount = 0;
  let totalQuantity = 0;
  let invoicesDownloaded = 0;

  const byYear = {};

  for (const o of orders) {
    const t = parseCurrencyNumber(o.totalNumeric ?? o.total);
    const tx = parseCurrencyNumber(o.taxNumeric ?? o.tax);
    const sh = parseCurrencyNumber(o.shippingNumeric ?? o.shipping);
    const shr = parseCurrencyNumber(o.shippingRefundNumeric ?? o.shippingRefund);
    const gf = parseCurrencyNumber(o.giftNumeric ?? o.gift);
    const sns = parseCurrencyNumber(o.subscribeAndSaveNumeric ?? o.subscribeAndSave);
    const rf = parseCurrencyNumber(o.refundNumeric ?? o.refund);

    totalSpent += t;
    totalTax += tx;
    totalShipping += sh;
    totalShippingRefund += shr;
    totalGift += gf;
    totalSubscribeAndSave += sns;
    totalRefund += rf;

    if (o.localInvoiceFile) {
      invoicesDownloaded += 1;
    }

    const items = Array.isArray(o.items) ? o.items : [];
    itemCount += items.length;
    const orderQty = items.reduce((acc, it) => acc + (Number(it.quantity) || 1), 0);
    totalQuantity += orderQty;

    const year = o.date && /^\d{4}/.test(o.date) ? o.date.slice(0, 4) : 'Unknown';
    if (!byYear[year]) {
      byYear[year] = {
        orderCount: 0,
        itemCount: 0,
        totalQuantity: 0,
        totalSpent: 0,
        totalTax: 0,
        totalShipping: 0,
        totalRefund: 0,
      };
    }
    byYear[year].orderCount += 1;
    byYear[year].itemCount += items.length;
    byYear[year].totalQuantity += orderQty;
    byYear[year].totalSpent = round2(byYear[year].totalSpent + t);
    byYear[year].totalTax = round2(byYear[year].totalTax + tx);
    byYear[year].totalShipping = round2(byYear[year].totalShipping + sh);
    byYear[year].totalRefund = round2(byYear[year].totalRefund + rf);
  }

  return {
    currency,
    orderCount: orders.length,
    itemCount,
    totalQuantity,
    invoicesDownloaded,
    totalSpent: round2(totalSpent),
    totalSpentFormatted: formatMoney(round2(totalSpent), currency),
    totalTax: round2(totalTax),
    totalTaxFormatted: formatMoney(round2(totalTax), currency),
    totalShipping: round2(totalShipping),
    totalShippingFormatted: formatMoney(round2(totalShipping), currency),
    totalShippingRefund: round2(totalShippingRefund),
    totalGift: round2(totalGift),
    totalGiftFormatted: formatMoney(round2(totalGift), currency),
    totalSubscribeAndSave: round2(totalSubscribeAndSave),
    totalRefund: round2(totalRefund),
    totalRefundFormatted: formatMoney(round2(totalRefund), currency),
    byYear,
  };
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows) {
  return '\ufeff' + rows.map(r => r.map(escapeCsvCell).join(',')).join('\n') + '\n';
}

function colLetter(index) {
  let s = '';
  let n = index;
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

export function buildOrdersCsv(orders, summary, { spreadsheetFormulas = false } = {}) {
  const headers = [
    'order_id',
    'date',
    'recipient',
    'item_count',
    'items_summary',
    'total',
    'shipping',
    'shipping_refund',
    'tax',
    'gift_card',
    'subscribe_and_save',
    'refund',
    'payments',
    'order_url',
    'invoice_url',
    'printable_invoice_url',
    'local_invoice_file',
  ];

  const rows = [headers];

  for (const o of orders) {
    const items = Array.isArray(o.items) ? o.items : [];
    const itemsSummary = items
      .map(it => (it.quantity > 1 ? `(${it.quantity}x) ${it.description}` : it.description))
      .join(' | ');

    rows.push([
      o.orderId || '',
      o.date || '',
      o.who || '',
      items.length,
      itemsSummary,
      round2(parseCurrencyNumber(o.totalNumeric ?? o.total)).toFixed(2),
      round2(parseCurrencyNumber(o.shippingNumeric ?? o.shipping)).toFixed(2),
      round2(parseCurrencyNumber(o.shippingRefundNumeric ?? o.shippingRefund)).toFixed(2),
      round2(parseCurrencyNumber(o.taxNumeric ?? o.tax)).toFixed(2),
      round2(parseCurrencyNumber(o.giftNumeric ?? o.gift)).toFixed(2),
      round2(parseCurrencyNumber(o.subscribeAndSaveNumeric ?? o.subscribeAndSave)).toFixed(2),
      round2(parseCurrencyNumber(o.refundNumeric ?? o.refund)).toFixed(2),
      Array.isArray(o.payments) ? o.payments.join(' ; ') : '',
      o.orderUrl || '',
      o.invoiceUrl || '',
      o.printableInvoiceUrl || '',
      o.localInvoiceFile || '',
    ]);
  }

  // Totals row
  const lastDataRow = rows.length; // 1-indexed row in spreadsheet
  if (spreadsheetFormulas && orders.length > 0) {
    const numericCols = new Set([3, 5, 6, 7, 8, 9, 10, 11]);
    const totalRow = headers.map((_, i) => {
      if (i === 0) return `=SUBTOTAL(103,A2:A${lastDataRow}) & " orders"`;
      if (numericCols.has(i)) {
        const col = colLetter(i);
        return `=SUBTOTAL(109,${col}2:${col}${lastDataRow})`;
      }
      return '';
    });
    rows.push(totalRow);
  } else {
    rows.push([
      `TOTAL (${summary.orderCount} orders)`,
      '',
      '',
      summary.itemCount,
      '',
      summary.totalSpent.toFixed(2),
      summary.totalShipping.toFixed(2),
      summary.totalShippingRefund.toFixed(2),
      summary.totalTax.toFixed(2),
      summary.totalGift.toFixed(2),
      summary.totalSubscribeAndSave.toFixed(2),
      summary.totalRefund.toFixed(2),
      '',
      '',
      '',
      '',
      `${summary.invoicesDownloaded} downloaded`,
    ]);
  }

  return toCsv(rows);
}

export function buildItemsCsv(orders, summary, { spreadsheetFormulas = false } = {}) {
  const headers = [
    'order_id',
    'order_date',
    'recipient',
    'quantity',
    'description',
    'asin',
    'unit_price',
    'total_price',
    'order_total',
    'delivered',
    'shipment_status',
    'item_url',
    'order_url',
    'invoice_url',
    'local_invoice_file',
  ];

  const rows = [headers];
  let itemTotalSum = 0;

  for (const o of orders) {
    const items = Array.isArray(o.items) ? o.items : [];
    const orderTotalNum = round2(parseCurrencyNumber(o.totalNumeric ?? o.total));

    for (const it of items) {
      const unitNum = round2(parseCurrencyNumber(it.unitPriceNumeric ?? it.unitPrice));
      const totalNum = round2(parseCurrencyNumber(it.totalPriceNumeric ?? it.totalPrice));
      itemTotalSum += totalNum;

      rows.push([
        o.orderId || '',
        o.date || '',
        o.who || '',
        Number(it.quantity) || 1,
        it.description || '',
        it.asin || '',
        unitNum.toFixed(2),
        totalNum.toFixed(2),
        orderTotalNum.toFixed(2),
        it.delivered || '',
        it.shipmentStatus || '',
        it.url || '',
        o.orderUrl || '',
        o.invoiceUrl || '',
        o.localInvoiceFile || '',
      ]);
    }
  }

  const lastDataRow = rows.length;
  if (spreadsheetFormulas && rows.length > 1) {
    const totalRow = headers.map((_, i) => {
      if (i === 0) return `=SUBTOTAL(103,A2:A${lastDataRow}) & " items"`;
      if (i === 3 || i === 7) {
        const col = colLetter(i);
        return `=SUBTOTAL(109,${col}2:${col}${lastDataRow})`;
      }
      return '';
    });
    rows.push(totalRow);
  } else {
    rows.push([
      `TOTAL (${summary.itemCount} items)`,
      '',
      '',
      summary.totalQuantity,
      '',
      '',
      '',
      round2(itemTotalSum).toFixed(2),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
  }

  return toCsv(rows);
}

export function buildHtmlReport(data, summary) {
  // Safely embed JSON data inside a <script> tag (escape </script> and HTML comment markers)
  const safeJson = JSON.stringify({
    metadata: data.metadata,
    summary,
    orders: data.orders,
  }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Amazon Order History Report</title>
  <style>
    :root {
      --bg: #f6f8fa;
      --surface: #ffffff;
      --border: #d8dee4;
      --text: #1f2328;
      --muted: #656d76;
      --accent: #e47911;
      --accent-dark: #c46200;
      --link: #0969da;
      --pill-bg: #eef2f6;
      --row-hover: #f8fafc;
      --green: #1a7f37;
      --green-bg: #dafbe1;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    header {
      background: #131921;
      color: #fff;
      padding: 20px 28px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    header h1 {
      margin: 0;
      font-size: 1.35rem;
      font-weight: 600;
    }
    header h1 span { color: #ff9900; }
    header .meta {
      font-size: 0.85rem;
      color: #cbd5e1;
    }
    main {
      max-width: 1440px;
      margin: 0 auto;
      padding: 20px 24px 48px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }
    .kpi {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi .label {
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .kpi .value {
      margin-top: 4px;
      font-size: 1.45rem;
      font-weight: 700;
    }
    .kpi .sub {
      font-size: 0.78rem;
      color: var(--muted);
      margin-top: 2px;
    }
    .controls {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
      margin-bottom: 16px;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
    }
    .tabs {
      display: inline-flex;
      background: var(--pill-bg);
      padding: 3px;
      border-radius: 8px;
    }
    .tab-btn {
      border: 0;
      background: transparent;
      padding: 7px 14px;
      border-radius: 6px;
      font-size: 0.9rem;
      font-weight: 600;
      color: var(--muted);
      cursor: pointer;
    }
    .tab-btn.active {
      background: var(--surface);
      color: var(--text);
      box-shadow: 0 1px 2px rgba(0,0,0,0.08);
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      flex: 1;
      justify-content: flex-end;
    }
    input[type="search"], select {
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 12px;
      font-size: 0.9rem;
      background: #fff;
      color: var(--text);
    }
    input[type="search"] { min-width: 260px; }
    .btn {
      border: 1px solid var(--border);
      background: #fff;
      color: var(--text);
      padding: 7px 12px;
      border-radius: 6px;
      font-size: 0.85rem;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn:hover { background: #f3f4f6; }
    .btn-primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    .btn-primary:hover { background: var(--accent-dark); }
    .table-wrap {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.88rem;
    }
    th, td {
      padding: 10px 12px;
      text-align: left;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    th {
      background: #f8fafc;
      font-weight: 600;
      color: var(--muted);
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      white-space: nowrap;
      cursor: pointer;
      user-select: none;
    }
    tbody tr:hover { background: var(--row-hover); }
    tfoot td {
      background: #f8fafc;
      font-weight: 700;
      border-top: 2px solid var(--border);
    }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    a { color: var(--link); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 600;
      background: var(--pill-bg);
      color: var(--text);
      white-space: nowrap;
    }
    .badge-pdf {
      background: var(--green-bg);
      color: var(--green);
    }
    .item-list {
      margin: 0;
      padding-left: 16px;
    }
    .item-list li {
      margin-bottom: 4px;
    }
    .item-price {
      color: var(--muted);
      font-size: 0.82rem;
      margin-left: 6px;
      white-space: nowrap;
    }
    .links-col {
      display: flex;
      flex-direction: column;
      gap: 4px;
      white-space: nowrap;
    }
    .empty {
      padding: 36px;
      text-align: center;
      color: var(--muted);
    }
    @media print {
      .controls { display: none; }
      header { background: #fff; color: #000; border-bottom: 2px solid #000; }
      .table-wrap { border: 0; }
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1><span>Amazon</span> Order History &amp; Invoices Report</h1>
      <div class="meta" id="headerMeta"></div>
    </div>
    <div style="display:flex; gap:8px; flex-wrap:wrap;">
      <a class="btn" href="orders.csv" download>Download orders.csv</a>
      <a class="btn" href="items.csv" download>Download items.csv</a>
      <a class="btn" href="orders.json" download>Download orders.json</a>
      <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
    </div>
  </header>

  <main>
    <section class="kpi-grid" id="kpiGrid"></section>

    <section class="controls">
      <div class="tabs">
        <button class="tab-btn active" id="tabOrders" onclick="setView('orders')">Orders View</button>
        <button class="tab-btn" id="tabItems" onclick="setView('items')">Items View</button>
      </div>
      <div class="filters">
        <input type="search" id="searchInput" placeholder="Search order ID, item, ASIN, recipient, card..." oninput="render()" />
        <select id="yearFilter" onchange="render()">
          <option value="">All Years</option>
        </select>
        <select id="sortSelect" onchange="render()">
          <option value="date-desc">Newest first</option>
          <option value="date-asc">Oldest first</option>
          <option value="total-desc">Highest total first</option>
          <option value="total-asc">Lowest total first</option>
        </select>
      </div>
    </section>

    <section class="table-wrap" id="tableContainer"></section>
  </main>

  <script>
    const REPORT = ${safeJson};
    let currentView = 'orders';

    function esc(s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function fmtMoney(num) {
      const n = Number(num) || 0;
      const sym = REPORT.summary.currency || '$';
      return (n < 0 ? '-' : '') + sym + Math.abs(n).toFixed(2);
    }

    function init() {
      const m = REPORT.metadata || {};
      const dt = m.extractedAt ? new Date(m.extractedAt).toLocaleString() : '';
      document.getElementById('headerMeta').textContent =
        'Site: ' + (m.site || 'www.amazon.com') +
        (m.years && m.years.length ? ' • Years: ' + m.years.join(', ') : '') +
        (dt ? ' • Generated: ' + dt : '');

      const years = [...new Set(REPORT.orders.map(o => (o.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
      const yf = document.getElementById('yearFilter');
      for (const y of years) {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = y;
        yf.appendChild(opt);
      }

      render();
    }

    function setView(v) {
      currentView = v;
      document.getElementById('tabOrders').classList.toggle('active', v === 'orders');
      document.getElementById('tabItems').classList.toggle('active', v === 'items');
      render();
    }

    function getFilteredOrders() {
      const q = document.getElementById('searchInput').value.trim().toLowerCase();
      const yr = document.getElementById('yearFilter').value;
      const sort = document.getElementById('sortSelect').value;

      let list = REPORT.orders.filter(o => {
        if (yr && !(o.date || '').startsWith(yr)) return false;
        if (!q) return true;
        const haystack = [
          o.orderId,
          o.date,
          o.who,
          o.total,
          ...(o.payments || []),
          ...(o.items || []).map(it => it.description + ' ' + (it.asin || ''))
        ].join(' ').toLowerCase();
        return haystack.includes(q);
      });

      list.sort((a, b) => {
        if (sort === 'date-asc') return (a.date || '').localeCompare(b.date || '');
        if (sort === 'total-desc') return (b.totalNumeric || 0) - (a.totalNumeric || 0);
        if (sort === 'total-asc') return (a.totalNumeric || 0) - (b.totalNumeric || 0);
        return (b.date || '').localeCompare(a.date || '');
      });
      return list;
    }

    function renderKpis(orders) {
      let spent = 0, tax = 0, shipping = 0, refund = 0, items = 0, qty = 0, invoices = 0;
      for (const o of orders) {
        spent += Number(o.totalNumeric) || 0;
        tax += Number(o.taxNumeric) || 0;
        shipping += Number(o.shippingNumeric) || 0;
        refund += Number(o.refundNumeric) || 0;
        if (o.localInvoiceFile) invoices++;
        for (const it of (o.items || [])) {
          items++;
          qty += Number(it.quantity) || 1;
        }
      }
      const cards = [
        { label: 'Orders', value: orders.length, sub: invoices + ' local invoice(s)' },
        { label: 'Items', value: items, sub: qty + ' total units' },
        { label: 'Grand Total', value: fmtMoney(spent), sub: 'filtered orders' },
        { label: 'Total Tax', value: fmtMoney(tax), sub: 'reported tax' },
        { label: 'Total Shipping', value: fmtMoney(shipping), sub: 'postage / delivery' },
        { label: 'Total Refunds', value: fmtMoney(refund), sub: 'order refunds' },
      ];
      document.getElementById('kpiGrid').innerHTML = cards.map(c =>
        '<div class="kpi"><div class="label">' + esc(c.label) + '</div>' +
        '<div class="value">' + esc(c.value) + '</div>' +
        '<div class="sub">' + esc(c.sub) + '</div></div>'
      ).join('');
    }

    function renderOrdersTable(orders) {
      if (!orders.length) {
        return '<div class="empty">No matching orders found.</div>';
      }
      let sumTotal = 0, sumTax = 0, sumShip = 0, sumRefund = 0, sumItems = 0;
      const body = orders.map(o => {
        sumTotal += Number(o.totalNumeric) || 0;
        sumTax += Number(o.taxNumeric) || 0;
        sumShip += Number(o.shippingNumeric) || 0;
        sumRefund += Number(o.refundNumeric) || 0;
        const its = o.items || [];
        sumItems += its.length;

        const itemsHtml = its.length
          ? '<ul class="item-list">' + its.map(it => {
              const qtyBadge = it.quantity > 1 ? '<span class="badge">' + it.quantity + 'x</span> ' : '';
              const title = it.url
                ? '<a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.description) + '</a>'
                : esc(it.description);
              const price = it.totalPrice || it.unitPrice
                ? '<span class="item-price">' + esc(it.totalPrice || it.unitPrice) + '</span>'
                : '';
              const asin = it.asin ? ' <span class="badge">' + esc(it.asin) + '</span>' : '';
              return '<li>' + qtyBadge + title + price + asin + '</li>';
            }).join('') + '</ul>'
          : '<span style="color:var(--muted)">No items parsed</span>';

        const invoiceLinks = [];
        if (o.localInvoiceFile) {
          invoiceLinks.push('<a class="badge badge-pdf" href="' + esc(o.localInvoiceFile) + '" target="_blank">Local Invoice</a>');
        }
        if (o.invoiceUrl) {
          invoiceLinks.push('<a href="' + esc(o.invoiceUrl) + '" target="_blank" rel="noopener noreferrer">Amazon Invoice</a>');
        }
        if (o.printableInvoiceUrl && o.printableInvoiceUrl !== o.invoiceUrl) {
          invoiceLinks.push('<a href="' + esc(o.printableInvoiceUrl) + '" target="_blank" rel="noopener noreferrer">Printable Summary</a>');
        }

        return '<tr>' +
          '<td><a href="' + esc(o.orderUrl) + '" target="_blank" rel="noopener noreferrer"><strong>' + esc(o.orderId) + '</strong></a><div style="font-size:0.78rem;color:var(--muted)">' + esc(o.who || '') + '</div></td>' +
          '<td style="white-space:nowrap">' + esc(o.date || '?') + '</td>' +
          '<td>' + itemsHtml + '</td>' +
          '<td class="num"><strong>' + fmtMoney(o.totalNumeric) + '</strong></td>' +
          '<td class="num">' + (o.taxNumeric ? fmtMoney(o.taxNumeric) : '-') + '</td>' +
          '<td class="num">' + (o.shippingNumeric ? fmtMoney(o.shippingNumeric) : '-') + '</td>' +
          '<td class="num">' + (o.refundNumeric ? fmtMoney(o.refundNumeric) : '-') + '</td>' +
          '<td><div style="font-size:0.8rem;color:var(--muted)">' + esc((o.payments || []).join('; ') || '-') + '</div></td>' +
          '<td><div class="links-col">' + invoiceLinks.join('') + '</div></td>' +
        '</tr>';
      }).join('');

      return '<table><thead><tr>' +
        '<th>Order</th><th>Date</th><th>Items</th><th class="num">Total</th><th class="num">Tax</th><th class="num">Shipping</th><th class="num">Refund</th><th>Payments</th><th>Invoices</th>' +
        '</tr></thead><tbody>' + body + '</tbody><tfoot><tr>' +
        '<td colspan="2">Total (' + orders.length + ' orders)</td>' +
        '<td>' + sumItems + ' item(s)</td>' +
        '<td class="num">' + fmtMoney(sumTotal) + '</td>' +
        '<td class="num">' + fmtMoney(sumTax) + '</td>' +
        '<td class="num">' + fmtMoney(sumShip) + '</td>' +
        '<td class="num">' + fmtMoney(sumRefund) + '</td>' +
        '<td colspan="2"></td>' +
        '</tr></tfoot></table>';
    }

    function renderItemsTable(orders) {
      const q = document.getElementById('searchInput').value.trim().toLowerCase();
      const rows = [];
      let sumQty = 0, sumTotal = 0;

      for (const o of orders) {
        for (const it of (o.items || [])) {
          if (q) {
            const hay = [o.orderId, o.date, o.who, it.description, it.asin].join(' ').toLowerCase();
            if (!hay.includes(q)) continue;
          }
          sumQty += Number(it.quantity) || 1;
          sumTotal += Number(it.totalPriceNumeric) || 0;
          const link = it.url
            ? '<a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.description) + '</a>'
            : esc(it.description);
          const invLink = o.localInvoiceFile
            ? '<a class="badge badge-pdf" href="' + esc(o.localInvoiceFile) + '" target="_blank">PDF</a> '
            : '';
          const amzInv = o.invoiceUrl
            ? '<a href="' + esc(o.invoiceUrl) + '" target="_blank" rel="noopener noreferrer">Amazon</a>'
            : '';

          rows.push('<tr>' +
            '<td style="white-space:nowrap">' + esc(o.date || '?') + '</td>' +
            '<td style="white-space:nowrap"><a href="' + esc(o.orderUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(o.orderId) + '</a></td>' +
            '<td>' + link + '</td>' +
            '<td>' + (it.asin ? '<span class="badge">' + esc(it.asin) + '</span>' : '-') + '</td>' +
            '<td class="num">' + (Number(it.quantity) || 1) + '</td>' +
            '<td class="num">' + (it.unitPriceNumeric ? fmtMoney(it.unitPriceNumeric) : esc(it.unitPrice || '-')) + '</td>' +
            '<td class="num"><strong>' + (it.totalPriceNumeric ? fmtMoney(it.totalPriceNumeric) : esc(it.totalPrice || '-')) + '</strong></td>' +
            '<td style="white-space:nowrap">' + invLink + amzInv + '</td>' +
          '</tr>');
        }
      }

      if (!rows.length) {
        return '<div class="empty">No matching items found.</div>';
      }

      return '<table><thead><tr>' +
        '<th>Date</th><th>Order</th><th>Item</th><th>ASIN</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Line Total</th><th>Invoice</th>' +
        '</tr></thead><tbody>' + rows.join('') + '</tbody><tfoot><tr>' +
        '<td colspan="4">Total (' + rows.length + ' items)</td>' +
        '<td class="num">' + sumQty + '</td>' +
        '<td></td>' +
        '<td class="num">' + fmtMoney(sumTotal) + '</td>' +
        '<td></td>' +
        '</tr></tfoot></table>';
    }

    function render() {
      const orders = getFilteredOrders();
      renderKpis(orders);
      const container = document.getElementById('tableContainer');
      container.innerHTML = currentView === 'orders'
        ? renderOrdersTable(orders)
        : renderItemsTable(orders);
    }

    init();
  </script>
</body>
</html>
`;
}

export async function exportAll(data, outDir, options = {}) {
  const { spreadsheetFormulas = false } = options;
  await fs.mkdir(outDir, { recursive: true });

  const site = data.metadata?.site || 'www.amazon.com';
  const summary = computeSummary(data.orders, site);

  const ordersCsvPath = path.join(outDir, 'orders.csv');
  const itemsCsvPath = path.join(outDir, 'items.csv');
  const jsonPath = path.join(outDir, 'orders.json');
  const htmlPath = path.join(outDir, 'report.html');

  await Promise.all([
    fs.writeFile(ordersCsvPath, buildOrdersCsv(data.orders, summary, { spreadsheetFormulas }), 'utf8'),
    fs.writeFile(itemsCsvPath, buildItemsCsv(data.orders, summary, { spreadsheetFormulas }), 'utf8'),
    fs.writeFile(jsonPath, JSON.stringify({ metadata: data.metadata, summary, orders: data.orders }, null, 2), 'utf8'),
    fs.writeFile(htmlPath, buildHtmlReport(data, summary), 'utf8'),
  ]);

  return {
    summary,
    files: {
      ordersCsvPath,
      itemsCsvPath,
      jsonPath,
      htmlPath,
    },
  };
}
