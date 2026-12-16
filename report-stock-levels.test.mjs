import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
const marker = '/* js/rapport.js */';
const start = html.indexOf(marker);
const end = html.indexOf('</script>', start);
assert.ok(start >= 0 && end > start, 'report script should exist in the dashboard');
const reportScript = html.slice(start + marker.length, end);

test('report renders exact lubricant and battery quantities by requested site and unit', async () => {
  const availability = [
    ['Run Date: 12/10/2026'],
    ['LOCATION', 'ITEM', 'ITEM_UOM_CODE', 'QTY', 'VAL', 'DT_LAST_MOV'],
    ['SPDF', 'TEXACO-02', 'L', '12', '120', '01/12/2026'],
    ['SPDF', 'TEXACO-03', 'L', '3', '30', '01/12/2026'],
    ['SPDF', 'TEXACO-004', 'L', '100', '1000', '01/12/2026'],
    ['SPDF', '147789-L', 'PCS', '5', '500', '01/12/2026'],
    ['SPDFAS', '7905166-L', 'PCS', '4', '400', '01/12/2026'],
    ['SPDFLI', 'HUILE', 'L', '20', '200', '01/12/2026'],
    ['SPDFLI', '3703010-L', 'PCS', '3', '300', '01/12/2026'],
    ['CWSPDF', '147789-L', 'PCS', '100', '10000', '01/12/2026']
  ];
  const consumption = [
    ['Réf', '', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 'Total général']
  ];
  const records = ['TEXACO-02', 'TEXACO-03', 'TEXACO-004', 'HUILE', '147789-L', '7905166-L', '3703010-L']
    .map(ref => ({ ref, name: ref, applications: [] }));
  let reportView;
  const document = {
    body: { classList: { toggle() {} } },
    getElementById() { return null; },
    querySelector() { return { firstChild: null, append(element) { reportView = element; }, insertBefore(element) { reportView = element; } }; },
    createElement() {
      return {
        dataset: {},
        setAttribute() {},
        addEventListener() {},
        innerHTML: ''
      };
    }
  };
  const context = {
    window: { __dfCatalogue: async () => ({ records }) },
    document,
    sessionStorage: { getItem() { return '1'; } },
    state: { page: 'Rapport', metadata: { stockSourceDate: '2026-12-10' } },
    DF_TABS: { disponibilite: 'availability', consommation: 'consumption' },
    async dfFetchTab(tab) { return { rows: tab === 'availability' ? availability : consumption }; },
    partConso12m() { return 0; },
    navigation() {},
    icons() {},
    esc(value) { return String(value).replace(/[&<>"']/g, ''); }
  };
  vm.runInNewContext(reportScript, context);
  await new Promise(resolve => setTimeout(resolve, 10));

  assert.ok(reportView, 'report view should render');
  const section = reportView.innerHTML.match(/<section class="rp-section" aria-labelledby="rp-level-title">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(section, 'site-level section should replace the ABC/D placeholder');
  assert.match(section, /Lubrifiants et batteries — quantités par site/);
  assert.doesNotMatch(section, /CWSPDF/);
  assert.match(section, /<strong>SPDF<\/strong>/);
  assert.match(section, /<strong>SPDFAS<\/strong>/);
  assert.match(section, /<strong>SPDFAG<\/strong>/);
  assert.match(section, /<strong>SPDFTG<\/strong>/);
  assert.match(section, /<strong>SPDFMK<\/strong>/);
  assert.match(section, /<strong>SPDFLI<\/strong>/);
  assert.match(section, /15,0<\/b><small>L<\/small>/);
  assert.match(section, /20,0<\/b><small>L<\/small>/);
  assert.match(section, /5,0<\/b><small>PCS<\/small>/);
  assert.match(section, /4,0<\/b><small>PCS<\/small>/);
  assert.match(section, /3,0<\/b><small>PCS<\/small>/);
  assert.doesNotMatch(section, /100,0/);
});
