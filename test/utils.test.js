import test from 'node:test';
import assert from 'node:assert/strict';
import { isOnSiteUrl } from '../src/utils.js';

test('isOnSiteUrl accepts URLs on the --site domain and its subdomains', () => {
  assert.equal(isOnSiteUrl('https://www.amazon.com/your-orders/orders', 'www.amazon.com'), true);
  assert.equal(isOnSiteUrl('https://amazon.com/gp/css/summary/print.html', 'www.amazon.com'), true);
  assert.equal(isOnSiteUrl('https://smile.amazon.com/gp/your-account/order-details', 'www.amazon.com'), true);
  assert.equal(isOnSiteUrl('http://www.amazon.com/', 'www.amazon.com'), true);
  assert.equal(isOnSiteUrl('https://WWW.AMAZON.COM/x', 'www.amazon.com'), true);
  assert.equal(isOnSiteUrl('https://www.amazon.co.uk/gp/your-account/order-history', 'www.amazon.co.uk'), true);
  assert.equal(isOnSiteUrl('https://www.amazon.com:443/x', 'www.amazon.com'), true);
});

test('isOnSiteUrl rejects other sites, lookalikes, other Amazon regions and non-web URLs', () => {
  assert.equal(isOnSiteUrl('https://example.com/', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('https://amazon.com.example.net/', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('https://notamazon.com/', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('https://www.amazon.com@evil.example/', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('https://www.amazon.co.uk/', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('javascript:alert(1)', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('file:///etc/passwd', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('/relative/path', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('', 'www.amazon.com'), false);
  assert.equal(isOnSiteUrl('https://www.amazon.com/', ''), false);
});
