import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');

test('catalogue data timestamp changes only when the Sheet snapshot changes', async () => {
  const start = html.indexOf("const dfLiveSignatureKey='df-live-sheet-signature';");
  const end = html.indexOf('function syncPill(){', start);
  assert.ok(start >= 0 && end > start, 'live Sheet timestamp tracker should exist');

  const values = new Map();
  let now = 1000;
  const context = {
    localStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, String(value)); }
    },
    Date: { now: () => now },
    TextEncoder,
    crypto
  };
  vm.runInNewContext(`${html.slice(start, end)};globalThis.record=dfRecordSheetSnapshot;Object.defineProperty(globalThis,'changedAt',{get:()=>dfLiveDataChangedAt});`, context);

  context.record('snapshot-a');
  assert.equal(context.changedAt, 1000);
  now = 2000;
  context.record('snapshot-a');
  assert.equal(context.changedAt, 1000, 'an unchanged snapshot should keep its original timestamp');
  context.record('snapshot-b');
  assert.equal(context.changedAt, 2000, 'a changed snapshot should get a new timestamp');
  assert.equal(values.get('df-live-sheet-signature'), 'snapshot-b');

  const reloadContext = {
    localStorage: context.localStorage,
    Date: { now: () => 3000 },
    TextEncoder,
    crypto
  };
  vm.runInNewContext(`${html.slice(start, end)};globalThis.record=dfRecordSheetSnapshot;Object.defineProperty(globalThis,'changedAt',{get:()=>dfLiveDataChangedAt});`, reloadContext);
  reloadContext.record('snapshot-b');
  assert.equal(reloadContext.changedAt, 2000, 'an unchanged snapshot should retain its timestamp after reload');
});

test('PO iframe sync timestamp is persisted and changed only for new Sheet data', () => {
  const match = html.match(/<script id="df-po-change-timestamp">([\s\S]*?)<\/script>/);
  assert.ok(match, 'PO timestamp patch should be installed before the PO iframe script');
  const poLine = html.split(/\r?\n/).find(line => line.startsWith('const PO_HTML='));
  assert.ok(poLine, 'embedded PO page should exist');
  const poContext = {};
  vm.runInNewContext(`${poLine};globalThis.poHtml=PO_HTML;`, poContext);
  class Frame {}
  Object.defineProperty(Frame.prototype, 'srcdoc', {
    configurable: true,
    get() { return this.html; },
    set(value) { this.html = value; }
  });
  const frame = new Frame();
  vm.runInNewContext(match[1], {
    HTMLIFrameElement: Frame,
    document: { getElementById: () => frame }
  });

  frame.srcdoc = poContext.poHtml;

  assert.match(frame.srcdoc, /df-po-sheet-signature/);
  assert.match(frame.srcdoc, /await poDataDigest\(dataSignature\(rows\)\)/);
  assert.match(frame.srcdoc, /if\(hasChanged\|\|!lastDataChangedAt\)/);
  assert.match(frame.srcdoc, /new Date\(lastDataChangedAt \|\| Date\.now\(\)\)/);
  assert.match(frame.srcdoc, /localStorage\.setItem\('df-po-sheet-signature',newSig\)/);
  const syncScript = [...frame.srcdoc.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(script => script[1])
    .find(script => script.includes('poDataDigest'));
  assert.ok(syncScript, 'patched PO sync script should exist');
  assert.doesNotThrow(() => new Function(syncScript), 'patched PO sync script should remain valid JavaScript');
});
