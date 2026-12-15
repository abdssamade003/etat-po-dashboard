(function (root) {
  const fields = [
    { label: '备件号', pattern: /备件号/i },
    { label: 'Parts No.', pattern: /\bParts\s*No\b\.?/i },
    { label: 'Part No.', pattern: /\bPart\s*No\b\.?/i },
    { label: 'P/N', pattern: /\bP\s*\/\s*N\b/i },
    { label: 'Part Number', pattern: /\bPart\s*Number\b/i },
    { label: 'Ref', pattern: /\bRef\b/i },
    { label: 'N° PO', pattern: /\b(?:N\s*[°º]?\s*PO|R[ée]f(?:[ée]rence|erence|erance)?|Ref(?:[ée]rence|erence|erance)?|Reference|Referance)\b/i }
  ];
  const valuePattern = /^\s*(?:[:：.]+\s*)?([A-Z0-9][A-Z0-9./-]*)/i;
  const ambiguousPairs = ['B8', 'O0', 'I1', 'L1', 'S5', 'Z2'];

  function getBox(word) {
    const box = word && word.bbox;
    return box && [box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) ? box : null;
  }

  function groupRows(words) {
    const rows = [];
    for (const word of words) {
      const box = getBox(word);
      if (!box || !String(word.text || '').trim()) continue;
      const height = box.y1 - box.y0;
      const center = (box.y0 + box.y1) / 2;
      let row = rows.find(item => Math.abs(item.center - center) <= Math.max(10, Math.min(item.height, height) * 0.85));
      if (!row) {
        row = { center, height, words: [] };
        rows.push(row);
      }
      const count = row.words.length;
      row.words.push(word);
      row.center = (row.center * count + center) / (count + 1);
      row.height = Math.max(row.height, height);
    }
    return rows.map(row => {
      row.words.sort((a, b) => getBox(a).x0 - getBox(b).x0);
      return { text: row.words.map(word => String(word.text || '')).join(' '), words: row.words };
    });
  }

  function getLines(data) {
    const lines = Array.isArray(data.lines)
      ? data.lines.map(line => ({ text: String(line.text || ''), words: Array.isArray(line.words) ? line.words : [] }))
      : String(data.text || '').split(/\r?\n/).map(text => ({ text, words: [] }));
    if (Array.isArray(data.words)) lines.push(...groupRows(data.words));
    return lines;
  }

  function findReference(data) {
    const candidates = [];
    for (const line of getLines(data || {})) {
      const orderedWords = line.words.filter(word => getBox(word)).sort((a, b) => getBox(a).x0 - getBox(b).x0);
      const text = orderedWords.length
        ? orderedWords.map(word => String(word.text || '')).join(' ')
        : line.text;
      for (let priority = 0; priority < fields.length; priority++) {
        const field = fields[priority];
        const labelMatch = field.pattern.exec(text);
        if (!labelMatch) continue;
        const tail = text.slice(labelMatch.index + labelMatch[0].length);
        const valueMatch = valuePattern.exec(tail);
        if (!valueMatch || !/\d/.test(valueMatch[1])) continue;

        const reference = valueMatch[1];
        const start = labelMatch.index + labelMatch[0].length + valueMatch[0].indexOf(valueMatch[1]);
        const end = start + reference.length;
        let offset = 0;
        const valueWords = [];
        const valueBoxes = [];
        for (const word of orderedWords) {
          const wordText = String(word.text || '');
          const wordStart = offset;
          const wordEnd = wordStart + wordText.length;
          if (wordEnd > start && wordStart < end) {
            valueWords.push(word);
            const box = getBox(word);
            const startInWord = Math.max(0, start - wordStart);
            const endInWord = Math.min(wordText.length, end - wordStart);
            const charWidth = (box.x1 - box.x0) / wordText.length;
            valueBoxes.push({
              ...box,
              x0: Math.max(box.x0, box.x0 + startInWord * charWidth - 2),
              x1: Math.min(box.x1, box.x0 + endInWord * charWidth + 2)
            });
          }
          offset = wordEnd + 1;
        }
        const valueBox = valueBoxes.length ? {
          x0: Math.min(...valueBoxes.map(box => box.x0)),
          y0: Math.min(...valueBoxes.map(box => box.y0)),
          x1: Math.max(...valueBoxes.map(box => box.x1)),
          y1: Math.max(...valueBoxes.map(box => box.y1))
        } : null;
        const scores = valueWords.map(word => Number(word.confidence)).filter(Number.isFinite);
        candidates.push({
          reference,
          field: field.label,
          priority,
          confidence: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : Number(data.confidence) || 0,
          valueBox
        });
      }
    }
    return candidates.sort((a, b) => a.priority - b.priority || b.confidence - a.confidence)[0] || null;
  }

  function readCroppedReferences(data) {
    const readings = [];
    for (const word of data.words || []) {
      const reference = String(word.text || '').trim();
      if (/\d/.test(reference) && /^[A-Z0-9][A-Z0-9./-]*$/i.test(reference)) {
        readings.push({ reference, confidence: Number(word.confidence) || 0 });
      }
    }
    if (!readings.length) {
      for (const reference of String(data.text || '').match(/[A-Z0-9][A-Z0-9./-]*/gi) || []) {
        if (/\d/.test(reference)) readings.push({ reference, confidence: Number(data.confidence) || 0 });
      }
    }
    const unique = new Map();
    for (const reading of readings) {
      const key = reading.reference.toUpperCase();
      if (!unique.has(key) || unique.get(key).confidence < reading.confidence) unique.set(key, reading);
    }
    return [...unique.values()].sort((a, b) => b.confidence - a.confidence);
  }

  function readingsAreAmbiguous(first, second) {
    const a = Array.from(String(first || '').toUpperCase());
    const b = Array.from(String(second || '').toUpperCase());
    if (a.length !== b.length) return false;
    let differs = false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      differs = true;
      if (!ambiguousPairs.some(pair => pair.includes(a[i]) && pair.includes(b[i]))) return false;
    }
    return differs;
  }

  root.DFOcrReference = Object.freeze({ findReference, readCroppedReferences, readingsAreAmbiguous });
})(typeof window === 'undefined' ? globalThis : window);
