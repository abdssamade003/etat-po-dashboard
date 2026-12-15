import test from 'node:test';
import assert from 'node:assert/strict';
import './public/js/ocr-reference.js';

const { findReference, readCroppedReferences, readingsAreAmbiguous } = globalThis.DFOcrReference;
const word = (text, x0, x1, confidence = 94) => ({
  text,
  confidence,
  bbox: { x0, y0: 20, x1, y1: 40 }
});

test('findReference selects the highest-priority labeled field and returns its value box', () => {
  const data = {
    lines: [
      { text: 'Ref: R-100', words: [word('Ref:', 10, 35), word('R-100', 45, 80)] },
      { text: 'Part No.: 37720201600D031A', words: [word('Part', 10, 40), word('No.:', 45, 72), word('37720201600D031A', 80, 190)] }
    ]
  };
  assert.deepEqual(findReference(data), {
    reference: '37720201600D031A',
    field: 'Part No.',
    priority: 2,
    confidence: 94,
    valueBox: { x0: 80, y0: 20, x1: 190, y1: 40 }
  });
});

test('Chinese parts label takes priority and unrelated contract/barcode codes are ignored', () => {
  const data = {
    text: 'Contract No.: DF-MAR1(GM)D2603-01Z\nBarcode: 2604300060883\n备件号：B015251\nParts No.: 8979476890'
  };
  assert.equal(findReference(data).reference, 'B015251');
  assert.equal(findReference(data).field, '备件号');
  assert.equal(findReference({ text: 'Contract No.: X2605060015\nBarcode: 2604300060883' }), null);
});

test('all supported English field labels return their exact associated values', () => {
  for (const [label, expected] of [
    ['Parts No.: 8979476890', '8979476890'],
    ['Part No.: 37720201600D031A', '37720201600D031A'],
    ['P/N: 1203091-V91711', '1203091-V91711'],
    ['Part Number: B021288', 'B021288'],
    ['Ref: 1369-288VP', '1369-288VP']
  ]) {
    assert.equal(findReference({ text: label }).reference, expected);
  }
});

test('invoice N PO and reference labels return the PO number', () => {
  for (const text of [
    'N° PO: 2026000393',
    'Référence: 2026000393',
    'Reference: 2026000393',
    'Réf: 2026000393',
    'Reference.: DFSPLPC-2026000354',
    'Referance: DFSPLPC-2026000354',
    'Réference: DFSPLPC-2026000354',
    'Référence: DFSPLPC-2026000354'
  ]) {
    const detected = findReference({ text });
    assert.ok(detected, 'N° PO label should be detected for: ' + text);
    assert.equal(detected.reference, text.includes('2026000354') ? 'DFSPLPC-2026000354' : '2026000393');
    assert.equal(detected.field, 'N° PO');
  }
});

test('DFSPLPO invoice references are preserved exactly', () => {
  const detected = findReference({ text: 'Référence: DFSPLPO-2026000433' });
  assert.equal(detected.reference, 'DFSPLPO-2026000433');
  assert.equal(detected.field, 'N° PO');
});

test('a merged OCR word crops to the value portion rather than the field label', () => {
  const merged = word('PartNo.:37720201600D031A', 10, 260);
  const detected = findReference({ words: [merged] });
  assert.equal(detected.reference, '37720201600D031A');
  assert.ok(detected.valueBox.x0 > merged.bbox.x0);
});

test('cropped readings preserve ambiguous characters exactly', () => {
  const reading = 'B8O0I1-S5Z2';
  assert.deepEqual(readCroppedReferences({
    words: [word(reading, 0, 100, 88), word('No.', 110, 125, 99)]
  }), [{ reference: reading, confidence: 88 }]);
});

test('only known character-confusion pairs qualify for alternatives', () => {
  assert.equal(readingsAreAmbiguous('B021288', '8021288'), true);
  assert.equal(readingsAreAmbiguous('B021288', 'A021288'), false);
  assert.equal(readingsAreAmbiguous('B021288', 'B02128'), false);
});
