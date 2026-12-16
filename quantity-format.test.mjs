import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
const start = html.indexOf('const quantityNumberFormatter=');
const end = html.indexOf('\nfunction formatStockQuantity', start);
assert.ok(start >= 0 && end > start, 'shared quantity formatter should be defined in the dashboard');
const helper = html.slice(start, end);
const context = { Intl, Number };
vm.runInNewContext(`${helper};globalThis.formatQuantity=formatQuantity;`, context);

test('quantity formatter removes only unnecessary trailing decimal zeros', () => {
  const { formatQuantity } = context;
  assert.equal(formatQuantity(416), '416');
  assert.equal(formatQuantity(0), '0');
  assert.equal(formatQuantity(215.5), '215,5');
  assert.equal(formatQuantity(307.1), '307,1');
  assert.equal(formatQuantity(358.2), '358,2');
  assert.equal(formatQuantity(116.5), '116,5');
  assert.equal(formatQuantity(5.999), '5,999');
  assert.equal(formatQuantity(0.00000000000000000012), '0,00000000000000000012');
});

test('quantity formatter handles missing and invalid values explicitly', () => {
  const { formatQuantity } = context;
  assert.equal(formatQuantity(null), '—');
  assert.equal(formatQuantity(undefined), '—');
  assert.equal(formatQuantity(''), '—');
  assert.equal(formatQuantity('not-a-number'), '—');
});
