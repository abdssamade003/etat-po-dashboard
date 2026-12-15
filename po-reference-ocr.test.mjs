import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('./public/js/po-reference-ocr.js', import.meta.url), 'utf8');

function loadOCR(fetch) {
  const window = { parent: { location: { origin: 'https://dashboard.example' } } };
  vm.runInNewContext(source, { window, URL, fetch, console });
  return window.DFPoReferenceOCR;
}

test('OCR does not read invoice documents when Sheet write-back is not configured', async () => {
  const requests = [];
  const ocr = loadOCR(async url => {
    requests.push(new URL(url).pathname);
    return Response.json({ configured: false, authenticated: false });
  });
  const row = {
    facture: 'INV-123',
    po: 'BC2026001234',
    pieceUrl: 'https://drive.google.com/file/d/1W40tOlCb09zW7oOmDOAfUZ2/view'
  };

  await ocr.process([row], false);

  assert.deepEqual(requests, ['/po-reference/status']);
  assert.equal(row.poOcrStatus, 'writer-not-configured');
});

test('a known DFSPLPO reference is written back without rereading the document', async () => {
  const requests = [];
  const ocr = loadOCR(async (url, options = {}) => {
    const path = new URL(url).pathname;
    requests.push({ path, options });
    if (path === '/po-reference/status') return Response.json({ configured: true, authenticated: true });
    return Response.json({ ok: true, status: 'saved' });
  });
  const row = {
    facture: 'INV-123',
    po: 'BC2026001234',
    reference: 'DFSPLPO-2026000433',
    pieceUrl: 'https://drive.google.com/file/d/1W40tOlCb09zW7oOmDOAfUZ2/view'
  };

  await ocr.process([row], false);
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.deepEqual(requests.map(request => request.path), ['/po-reference/status', '/po-reference']);
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    invoice: 'INV-123',
    fileId: '1W40tOlCb09zW7oOmDOAfUZ2',
    reference: 'DFSPLPO-2026000433'
  });
  assert.equal(row.po, 'DFSPLPO-2026000433');
});
