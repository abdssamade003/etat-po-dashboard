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
const formatterStart = html.indexOf('const quantityNumberFormatter=');
const formatterEnd = html.indexOf('\nfunction formatStockQuantity', formatterStart);
assert.ok(formatterStart >= 0 && formatterEnd > formatterStart, 'shared quantity formatter should be defined');
const formatterContext = { Intl, Number };
vm.runInNewContext(`${html.slice(formatterStart, formatterEnd)};globalThis.formatQuantity=formatQuantity;`, formatterContext);

test('report renders QTY and red UNCF_QTY by reference and site without unit labels', async () => {
  const availability = [
    ['Run Date: 12/10/2026'],
    ['LOCATION', 'ITEM', 'ITEM_UOM_CODE', 'QTY', 'UNCF_QTY', 'VAL', 'DT_LAST_MOV'],
    ['SPDF', 'TEXACO-02', 'L', '12', '4', '120', '01/12/2026'],
    ['SPDF', 'TEXACO-03', 'L', '3', '0.5', '30', '01/12/2026'],
    ['SPDF', 'TEXACO-004', 'L', '100', '50', '1000', '01/12/2026'],
    ['SPDF', '147789-L', 'PCS', '5', '2', '500', '01/12/2026'],
    ['SPDFAS', '7905166-L', 'PCS', '4', '1', '400', '01/12/2026'],
    ['SPDFLI', 'HUILE', 'L', '20', '10', '200', '01/12/2026'],
    ['SPDFLI', '3703010-L', 'PCS', '3', '1.5', '300', '01/12/2026'],
    ['CWSPDF', '147789-L', 'PCS', '100', '100', '10000', '01/12/2026']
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
    formatQuantity: formatterContext.formatQuantity,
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
  assert.match(section, /<table class="rp-level-table">/);
  assert.match(section, /<th scope="col">Référence<\/th>/);
  assert.match(section, /<th scope="col">SPDF<\/th>/);
  assert.match(section, /<th scope="col">SPDFAS<\/th>/);
  assert.match(section, /<th scope="col">SPDFAG<\/th>/);
  assert.match(section, /<th scope="col">SPDFTG<\/th>/);
  assert.match(section, /<th scope="col">SPDFMK<\/th>/);
  assert.match(section, /<th scope="col">SPDFLI<\/th>/);
  assert.doesNotMatch(section, /CWSPDF/);
  assert.match(section, /<th scope="rowgroup" colspan="7">Lubrifiants<\/th>/);
  assert.match(section, /<th scope="rowgroup" colspan="7">Batteries<\/th>/);
  assert.equal((section.match(/class="rp-level-item"/g) || []).length, 12, 'table should have one row per configured reference');
  const rowFor = reference => section.match(new RegExp(`<tr class="rp-level-item"><th scope="row">${reference}<\\/th>(.*?)<\\/tr>`))?.[1] || '';
  const texaco02 = rowFor('TEXACO-02');
  assert.match(texaco02, /class="rp-level-value"><b>12<\/b>/);
  assert.match(texaco02, /class="rp-level-value uncf"><small>UNCF_QTY<\/small><b>4<\/b>/);
  assert.doesNotMatch(texaco02, /3,0<\/b>/);
  assert.doesNotMatch(rowFor('TEXACO ATF'), /UNCF_QTY/, 'zero UNCF_QTY values should be hidden');
  assert.match(rowFor('TEXACO-03'), /class="rp-level-value"><b>3<\/b>.*?<small>UNCF_QTY<\/small><b>0,5<\/b>/);
  assert.match(rowFor('HUILE'), /class="rp-level-value"><b>20<\/b>.*?<small>UNCF_QTY<\/small><b>10<\/b>/);
  assert.match(rowFor('147789-L'), /class="rp-level-value"><b>5<\/b>.*?<small>UNCF_QTY<\/small><b>2<\/b>/);
  assert.match(rowFor('7905166-L'), /class="rp-level-value"><b>4<\/b>.*?<small>UNCF_QTY<\/small><b>1<\/b>/);
  assert.match(rowFor('3703010-L'), /class="rp-level-value"><b>3<\/b>.*?<small>UNCF_QTY<\/small><b>1,5<\/b>/);
  assert.doesNotMatch(section, /<small>QTY<\/small>/, 'QTY labels should be hidden');
  assert.equal(rowFor('TEXACO-004'), '', 'unconfigured oil refs should not be included');
  assert.doesNotMatch(section, /<small>(?:PCS|LTR)<\/small>/, 'unit labels should be removed');
  assert.doesNotMatch(section, /100,0/);
});
