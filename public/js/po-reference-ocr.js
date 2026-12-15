(function (root) {
  const pdfJsUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
  const workerUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const completed = new Map();
  const pending = new Set();
  const pendingWrites = new Set();
  const queue = [];
  let latestRows = [];
  let running = false;
  let writerConfigured;
  let writerAuthRequired = false;
  let pdfJsPromise;
  let ocrWorkerPromise;

  function isDFSPLPO(value) {
    return /^DFSPLPO-\d{6,}$/i.test(String(value || '').trim());
  }

  function escapeText(value) {
    return String(value || '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function driveId(value) {
    if (!value) return '';
    try {
      const url = new URL(value);
      if (url.hostname !== 'drive.google.com') return '';
      const match = url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)/);
      return match ? match[1] : url.searchParams.get('id') || '';
    } catch {
      return '';
    }
  }

  function display(row) {
    const reference = String(row.reference || '').trim();
    if (isDFSPLPO(reference)) return escapeText(reference);
    if (isDFSPLPO(row.po)) return escapeText(row.po);
    if (row.poOcrStatus === 'reading') return 'Lecture du PDF…';
    if (row.poOcrStatus === 'saving') return 'Enregistrement…';
    if (row.poOcrStatus === 'unsaved') return 'Non enregistré';
    if (row.poOcrStatus === 'failed') return 'Référence non détectée';
    if (row.poOcrStatus === 'missing') return 'PDF manquant';
    if (row.poOcrStatus === 'write-auth-required') return 'Accès Sheets requis';
    if (row.poOcrStatus === 'writer-not-configured') return 'Écriture Sheets requise';
    return escapeText(row.po || '—');
  }

  async function getPDFJS() {
    if (!pdfJsPromise) {
      pdfJsPromise = import(pdfJsUrl).then(pdfjs => {
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        return pdfjs;
      }).catch(error => {
        pdfJsPromise = null;
        throw error;
      });
    }
    return pdfJsPromise;
  }

  async function getOCRWorker() {
    if (!ocrWorkerPromise) {
      const engine = root.parent.Tesseract;
      if (!engine) throw new Error('Le moteur OCR n’est pas chargé.');
      ocrWorkerPromise = engine.createWorker('eng+fra', 1).then(async worker => {
        await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' });
        return worker;
      }).catch(error => {
        ocrWorkerPromise = null;
        throw error;
      });
    }
    return ocrWorkerPromise;
  }

  function linesFromPDF(items) {
    const rows = [];
    for (const item of items) {
      const text = String(item.str || '').trim();
      if (!text) continue;
      const y = Number(item.transform && item.transform[5]) || 0;
      let row = rows.find(candidate => Math.abs(candidate.y - y) < 3);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x: Number(item.transform && item.transform[4]) || 0, text });
    }
    return rows.sort((a, b) => b.y - a.y).map(row =>
      row.items.sort((a, b) => a.x - b.x).map(item => item.text).join(' ')
    );
  }

  async function fetchDocument(id) {
    const endpoint = new URL('/po-document', root.parent.location.origin);
    endpoint.searchParams.set('id', id);
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('Le serveur n’a pas pu lire le document (' + response.status + ').');
    return { data: await response.arrayBuffer(), type: response.headers.get('content-type') || '' };
  }

  async function checkWriter() {
    if (writerConfigured !== undefined) return writerConfigured;
    const endpoint = new URL('/po-reference/status', root.parent.location.origin);
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('Impossible de vérifier la configuration d’écriture Google Sheets.');
    const status = await response.json();
    writerAuthRequired = status.configured === true && status.authenticated !== true;
    writerConfigured = status.configured === true && status.authenticated === true;
    return writerConfigured;
  }

  async function saveReference(id, reference) {
    const invoices = [...new Set(latestRows
      .filter(row => driveId(row.pieceUrl) === id)
      .map(row => String(row.facture || '').trim())
      .filter(Boolean))];
    if (!invoices.length) throw new Error('Numéro de facture absent pour la sauvegarde.');
    const endpoint = new URL('/po-reference', root.parent.location.origin);
    for (const invoice of invoices) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice, fileId: id, reference })
      });
      if (!response.ok) throw new Error('Google Sheets a refusé la sauvegarde (' + response.status + ').');
      const result = await response.json();
      if (!result.ok) throw new Error('Google Sheets n’a pas confirmé la sauvegarde.');
    }
  }

  function scheduleSave(id, reference) {
    if (!id || pendingWrites.has(id)) return;
    pendingWrites.add(id);
    void saveReference(id, reference).then(() => {
      const result = { reference, saved: true, status: 'done' };
      completed.set(id, result);
      applyResult(id, result);
    }).catch(error => {
      console.warn('PO reference write-back failed for Drive file ' + id, error);
      const result = { reference, saved: false, writeFailed: true, status: 'unsaved' };
      completed.set(id, result);
      applyResult(id, result);
    }).finally(() => pendingWrites.delete(id));
  }

  async function recognizeImage(data, type) {
    const bitmap = await root.parent.createImageBitmap(new Blob([data], { type }));
    try {
      const canvas = root.parent.document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Impossible de préparer l’image pour l’OCR.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
      const result = await (await getOCRWorker()).recognize(canvas);
      const detected = root.parent.DFOcrReference.findReference(result.data);
      return detected && isDFSPLPO(detected.reference) ? detected.reference : '';
    } finally {
      bitmap.close();
    }
  }

  async function readReference(id) {
    const document = await fetchDocument(id);
    if (document.type.startsWith('image/')) return recognizeImage(document.data, document.type);
    if (document.type !== 'application/pdf') throw new Error('Type de document non pris en charge.');
    const pdfjs = await getPDFJS();
    const loadingTask = pdfjs.getDocument({ data: document.data });
    const pdf = await loadingTask.promise;
    try {
      for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 3); pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const lines = linesFromPDF(textContent.items);
        const textMatch = root.parent.DFOcrReference.findReference({ lines: lines.map(text => ({ text })) });
        if (textMatch && isDFSPLPO(textMatch.reference)) return textMatch.reference;

        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2.5, 2400 / baseViewport.width) });
        const canvas = root.parent.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('Impossible de préparer la page pour l’OCR.');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: context, viewport }).promise;
        const result = await (await getOCRWorker()).recognize(canvas);
        const detected = root.parent.DFOcrReference.findReference(result.data);
        if (detected && isDFSPLPO(detected.reference)) return detected.reference;
      }
      return '';
    } finally {
      await pdf.destroy();
    }
  }

  function applyResult(id, result) {
    for (const row of latestRows) {
      if (driveId(row.pieceUrl) !== id) continue;
      row.poOcrStatus = result.status || (result.reference ? 'done' : 'failed');
      if (result.reference) {
        row.reference = result.reference;
        if (result.saved) row.po = result.reference;
      }
    }
    if (typeof root.renderAll === 'function') root.renderAll();
  }

  async function drainQueue() {
    if (running) return;
    running = true;
    let readFailures = 0;
    let saveFailures = 0;
    try {
      while (queue.length) {
        const id = queue.shift();
        if (completed.has(id)) {
          applyResult(id, completed.get(id));
          continue;
        }
        try {
          const reference = await readReference(id);
          const result = { reference, saved: false, status: reference ? 'saving' : 'failed' };
          completed.set(id, result);
          applyResult(id, result);
          if (!reference) {
            readFailures++;
            continue;
          }
          pendingWrites.add(id);
          try {
            await saveReference(id, reference);
            result.saved = true;
            result.status = 'done';
            applyResult(id, result);
          } catch (error) {
            result.status = 'unsaved';
            result.writeFailed = true;
            console.warn('PO reference write-back failed for Drive file ' + id, error);
            applyResult(id, result);
            saveFailures++;
          } finally {
            pendingWrites.delete(id);
          }
        } catch (error) {
          console.warn('PO invoice OCR failed for Drive file ' + id, error);
          const result = { reference: '', status: 'failed' };
          completed.set(id, result);
          applyResult(id, result);
          readFailures++;
        } finally {
          pending.delete(id);
        }
      }
    } finally {
      running = false;
      if (readFailures && typeof root.showToast === 'function') {
        root.showToast(readFailures + ' document(s) n’ont pas fourni de numéro DFSPLPO lisible.', 'warn', 'Références PO');
      }
      if (saveFailures && typeof root.showToast === 'function') {
        root.showToast(saveFailures + ' référence(s) OCR restent à enregistrer dans Google Sheets.', 'error', 'Écriture Google Sheets');
      }
    }
  }

  async function process(rows, retryFailed) {
    latestRows = rows;
    let enabled;
    try {
      enabled = await checkWriter();
    } catch (error) {
      console.warn('PO reference write-back status unavailable', error);
      enabled = false;
      writerAuthRequired = false;
    }
    const newestFirst = [...rows].sort((a, b) => (b.dateSort || 0) - (a.dateSort || 0));
    for (const row of newestFirst) {
      const knownReference = String(row.reference || '').trim();
      const id = driveId(row.pieceUrl);
      if (isDFSPLPO(row.po)) {
        row.poOcrStatus = 'done';
        continue;
      }
      if (isDFSPLPO(knownReference)) {
        const previous = completed.get(id);
        if (previous && previous.saved) {
          row.po = knownReference;
          row.poOcrStatus = 'done';
        } else if (!enabled) {
          row.poOcrStatus = writerAuthRequired ? 'write-auth-required' : 'writer-not-configured';
        } else if (previous && previous.writeFailed && !retryFailed) {
          row.poOcrStatus = 'unsaved';
        } else if (id && !pendingWrites.has(id)) {
          row.poOcrStatus = 'saving';
          scheduleSave(id, knownReference);
        }
        continue;
      }
      if (!enabled) {
        row.poOcrStatus = writerAuthRequired ? 'write-auth-required' : 'writer-not-configured';
        continue;
      }
      if (!id) {
        row.poOcrStatus = 'missing';
        continue;
      }
      if (completed.has(id) && retryFailed && !completed.get(id).reference) completed.delete(id);
      const previous = completed.get(id);
      if (previous) {
        row.reference = previous.reference || row.reference;
        row.poOcrStatus = previous.status || (previous.reference ? 'done' : 'failed');
        if (previous.reference && !previous.saved && (retryFailed || !previous.writeFailed) && !pendingWrites.has(id)) {
          row.poOcrStatus = 'saving';
          scheduleSave(id, previous.reference);
        }
      } else {
        row.poOcrStatus = 'reading';
        if (!pending.has(id)) {
          pending.add(id);
          queue.push(id);
        }
      }
    }
    if (typeof root.renderAll === 'function') root.renderAll();
    void drainQueue();
  }

  root.DFPoReferenceOCR = Object.freeze({ display, process });
})(window);
