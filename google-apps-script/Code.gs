function doPost(e) {
  const properties = PropertiesService.getScriptProperties();
  const body = JSON.parse(e && e.postData && e.postData.contents || '{}');
  const expectedToken = properties.getProperty('PO_SYNC_TOKEN') || '';
  if (!expectedToken || !sameToken(String(body.token || ''), expectedToken)) {
    return jsonResponse({ ok: false, error: 'unauthorized' });
  }

  const invoice = String(body.invoice || '').trim();
  const fileId = String(body.fileId || '').trim();
  const reference = String(body.reference || '').trim().toUpperCase();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(invoice) ||
      !/^[A-Za-z0-9_-]{10,200}$/.test(fileId) ||
      !/^DFSPLPO-\d{6,}$/.test(reference)) {
    return jsonResponse({ ok: false, error: 'invalid_request' });
  }

  const spreadsheetId = properties.getProperty('PO_SHEET_ID') || '';
  const sheetId = Number(properties.getProperty('PO_SHEET_GID') || '0');
  if (!spreadsheetId || !Number.isInteger(sheetId)) {
    return jsonResponse({ ok: false, error: 'sheet_not_configured' });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    const sheet = spreadsheet.getSheets().find(candidate => candidate.getSheetId() === sheetId);
    if (!sheet) return jsonResponse({ ok: false, error: 'sheet_not_found' });

    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return jsonResponse({ ok: false, error: 'row_not_found' });
    const values = sheet.getRange(1, 1, lastRow, 8).getDisplayValues();
    const matchingRows = [];
    for (let index = 1; index < values.length; index++) {
      if (String(values[index][1]).trim() === invoice && extractDriveId(values[index][7]) === fileId) {
        matchingRows.push(index + 1);
      }
    }
    if (!matchingRows.length) return jsonResponse({ ok: false, error: 'row_not_found' });

    const conflictingRow = matchingRows.find(rowNumber => {
      const current = String(sheet.getRange(rowNumber, 4).getDisplayValue()).trim();
      return /^DFSPLPO-\d{6,}$/i.test(current) && current.toUpperCase() !== reference;
    });
    if (conflictingRow) return jsonResponse({ ok: false, error: 'reference_conflict', status: 'conflict' });

    matchingRows.forEach(rowNumber => sheet.getRange(rowNumber, 4).setValue(reference));
    SpreadsheetApp.flush();
    return jsonResponse({ ok: true, status: 'saved', rows: matchingRows.length });
  } catch (error) {
    return jsonResponse({ ok: false, error: 'sheet_write_failed' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function extractDriveId(value) {
  const text = String(value || '');
  const match = text.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/i) ||
    text.match(/[?&]id=([A-Za-z0-9_-]+)/i);
  return match ? match[1] : '';
}

function sameToken(candidate, expected) {
  if (candidate.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < candidate.length; index++) {
    difference |= candidate.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
