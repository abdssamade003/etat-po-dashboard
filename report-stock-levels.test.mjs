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
    ['SPDF', '147789-L', 'PCS', '5.999', '2', '500', '01/12/2026'],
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
  let exportClick;
  let downloadedBlob;
  let downloadName = '';
  const exportStatus = { textContent: '' };
  const FakeBlob = function (parts, options) {
    this.parts = parts;
    this.type = options.type;
  };
  const document = {
    body: { classList: { toggle() {} }, append() {} },
    getElementById() { return null; },
    querySelector() { return { firstChild: null, append(element) { reportView = element; }, insertBefore(element) { reportView = element; } }; },
    createElement(tag) {
      if (tag === 'a') {
        return {
          set href(value) {},
          set download(value) { downloadName = value; },
          click() {},
          remove() {}
        };
      }
      return {
        dataset: {},
        setAttribute() {},
        addEventListener(type, handler) { if (type === 'click') exportClick = handler; },
        querySelector() { return exportStatus; },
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
    Blob: FakeBlob,
    URL: {
      createObjectURL(blob) { downloadedBlob = blob; return 'blob:excel'; },
      revokeObjectURL() {}
    },
    TextEncoder,
    setTimeout() {},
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
  assert.match(section, /<th scope="col">Désignation<\/th>/);
  assert.match(section, /<th scope="col">SPDF<\/th>/);
  assert.match(section, /<th scope="col">SPDFAS<\/th>/);
  assert.match(section, /<th scope="col">SPDFAG<\/th>/);
  assert.match(section, /<th scope="col">SPDFTG<\/th>/);
  assert.match(section, /<th scope="col">SPDFMK<\/th>/);
  assert.match(section, /<th scope="col">SPDFLI<\/th>/);
  assert.match(section, /<tfoot><tr><th scope="col">Référence<\/th><th scope="col">Désignation<\/th><th scope="col">SPDF<\/th><th scope="col">SPDFAS<\/th><th scope="col">SPDFAG<\/th><th scope="col">SPDFTG<\/th><th scope="col">SPDFMK<\/th><th scope="col">SPDFLI<\/th><\/tr><\/tfoot>/);
  assert.doesNotMatch(section, /CWSPDF/);
  assert.match(section, /<th scope="rowgroup" colspan="8">Lubrifiants<\/th>/);
  assert.match(section, /<th scope="rowgroup" colspan="8">Batteries<\/th>/);
  assert.equal((section.match(/class="rp-level-item"/g) || []).length, 12, 'table should have one row per configured reference');
  const rowFor = reference => section.match(new RegExp(`<tr class="rp-level-item"><th scope="row">${reference}<\\/th>(.*?)<\\/tr>`))?.[1] || '';
  assert.equal(rowFor('HUILE'), '', 'HUILE should not appear in the site-level table');
  const texaco02 = rowFor('TEXACO-02');
  assert.match(texaco02, /<td class="rp-level-designation">5W30<\/td>/);
  assert.match(rowFor('TEXACO-03'), /<td class="rp-level-designation">10W40<\/td>/);
  assert.match(rowFor('TEXACO-04'), /<td class="rp-level-designation">0W20<\/td>/);
  assert.match(rowFor('TEXACO-1'), /<td class="rp-level-designation">15W40<\/td>/);
  assert.match(rowFor('TEXACO-10'), /<td class="rp-level-designation">Multigear R<\/td>/);
  assert.match(rowFor('TEXACO-20'), /<td class="rp-level-designation">GEAR OIL GL-5<\/td>/);
  assert.match(rowFor('147789-L'), /<td class="rp-level-designation">L6<\/td>/);
  assert.match(rowFor('3703010-L'), /<td class="rp-level-designation">L5 100AH 12V<\/td>/);
  assert.match(rowFor('7905160'), /<td class="rp-level-designation">L5 100AH<\/td>/);
  assert.match(rowFor('7905166-L'), /<td class="rp-level-designation">L1 12V 44Ah 360A<\/td>/);
  assert.match(rowFor('7905178-L'), /<td class="rp-level-designation">L2 12V 60 AH 510A<\/td>/);
  assert.match(texaco02, /class="rp-level-value"><b>12<\/b>/);
  assert.match(texaco02, /class="rp-level-value uncf"><small>UNCF_QTY<\/small><b>4<\/b>/);
  assert.doesNotMatch(texaco02, /3,0<\/b>/);
  assert.doesNotMatch(rowFor('TEXACO ATF'), /UNCF_QTY/, 'zero UNCF_QTY values should be hidden');
  assert.match(rowFor('TEXACO-03'), /class="rp-level-value"><b>3<\/b>.*?<small>UNCF_QTY<\/small><b>0,5<\/b>/);
  assert.match(rowFor('147789-L'), /class="rp-level-value"><b>5,999<\/b>.*?<small>UNCF_QTY<\/small><b>2<\/b>/);
  assert.match(rowFor('7905166-L'), /class="rp-level-value"><b>4<\/b>.*?<small>UNCF_QTY<\/small><b>1<\/b>/);
  assert.match(rowFor('3703010-L'), /class="rp-level-value"><b>3<\/b>.*?<small>UNCF_QTY<\/small><b>1,5<\/b>/);
  assert.doesNotMatch(section, /<small>QTY<\/small>/, 'QTY labels should be hidden');
  assert.equal(rowFor('TEXACO-004'), '', 'unconfigured oil refs should not be included');
  assert.doesNotMatch(section, /<small>(?:PCS|LTR)<\/small>/, 'unit labels should be removed');
  assert.doesNotMatch(section, /100,0/);
  assert.match(section, /<div class="rp-section-head"><h2 id="rp-level-title">Lubrifiants et batteries — quantités par site<\/h2><button[^>]+data-export="siteLevels"/);
  assert.ok(exportClick, 'Excel export click handler should be registered');
  exportClick({ target: { closest() { return { dataset: { export: 'siteLevels' } }; } } });
  assert.match(downloadName, /^rapport-pieces-lubrifiants-batteries-sites-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const workbook = new TextDecoder().decode(downloadedBlob.parts[0]);
  assert.match(workbook, /SPDF QTY/);
  assert.match(workbook, /SPDF UNCF_QTY/);
  assert.match(workbook, /TEXACO-02/);
  assert.match(workbook, /<c r="C3" t="inlineStr"><is><t xml:space="preserve">5W30<\/t><\/is><\/c>/);
  assert.match(workbook, /<c r="D3"><v>12<\/v><\/c>/);
  assert.match(workbook, /<c r="E3"><v>4<\/v><\/c>/);
  assert.match(workbook, /7905160/);
  assert.match(workbook, /L5 100AH/);
  assert.match(workbook, /GEAR OIL GL-5/);
  assert.doesNotMatch(workbook, /HUILE/, 'HUILE should not be included in the Excel export');
  assert.match(exportStatus.textContent, /Export Excel téléchargé/);
  const pcsKpi = reportView.innerHTML.match(/<article class="rp-card rp-kpi"><span>Total PCS<\/span>([\s\S]*?)<\/article>/)?.[1];
  assert.ok(pcsKpi, 'total PCS card should render');
  assert.match(pcsKpi, /<b>110 <span class="rp-ref-unit">PCS<\/span><\/b>/);
  assert.doesNotMatch(pcsKpi, /,999/);
});
